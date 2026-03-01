import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Network, type OutboxJobType, TxStatus } from '../../../generated/prisma/client.js';
import type { NetworksConfigMap } from '../../config/networks.config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TrackTransactionDto } from './dto/track-transaction.dto.js';
import type { TransactionResponseDto } from './dto/transaction-response.dto.js';
import { isTerminalStatus } from './transaction-status.enum.js';

// Результат операции track: запись + признак создания новой записи
export interface TrackResult {
  transaction: TransactionResponseDto;
  created: boolean;
}

// Данные для атомарного обновления статуса транзакции
// Счетчики reorgCount/rpcErrorCount задаются через increment (атомарная операция),
// а не абсолютным значением, что исключает потерю инкрементов при параллелизме
export interface TxStatusUpdateData {
  status: TxStatus;
  receiptBlockNumber?: bigint | null;
  receiptBlockHash?: string | null;
  receiptTxIndex?: number | null;
  receiptStatus?: number | null;
  firstSeenAt?: Date | null;
  lastSeenAt?: Date | null;
  finalizedAt?: Date | null;
  reorgCountIncrement?: number;
  rpcErrorCountIncrement?: number;
  lastRpcErrorAt?: Date | null;
  lastRpcErrorCode?: string | null;
  lastRpcErrorMessage?: string | null;
  nextCheckAt?: Date | null;
}

/**
 * Сервис управления отслеживаемыми транзакциями
 */
@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.networksConfig = configService.getOrThrow<NetworksConfigMap>('networks');
  }

  private readonly logger = new Logger(TransactionsService.name);
  private readonly networksConfig: NetworksConfigMap;

  // Постановка транзакции в отслеживание (idempotent)
  // Сначала findUnique (быстрый путь для повторных вызовов),
  // затем create+outbox в DB-транзакции для новых
  // P2002 catch срабатывает только при реальной гонке двух параллельных запросов
  async trackTransaction(dto: TrackTransactionDto): Promise<TrackResult> {
    const { txHash, network } = dto;

    // Проверка наличия конфигурации сети до записи в БД
    if (!this.networksConfig[network]) {
      throw new BadRequestException(
        `Сеть ${network} не сконфигурирована. Доступные: ${Object.keys(this.networksConfig).join(', ')}`,
      );
    }

    // Быстрый путь: проверка существующей записи без исключений
    const existing = await this.prisma.transaction.findUnique({
      where: { network_txHash: { network, txHash } },
    });

    if (existing) {
      return { transaction: this.toResponseDto(existing), created: false };
    }

    // Создание новой записи + outbox в одной DB-транзакции
    // P2002 catch - fallback на случай гонки двух одновременных create
    const now = new Date();

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const transaction = await tx.transaction.create({
          data: {
            txHash,
            network,
            status: TxStatus.PENDING,
            nextCheckAt: now,
          },
        });

        await tx.outboxJob.create({
          data: {
            type: 'TX_CHECK' as OutboxJobType,
            transactionId: transaction.id,
            runAt: now,
            payload: { txHash, network },
          },
        });

        return transaction;
      });

      this.logger.log(`Транзакция ${txHash} (${network}) поставлена в отслеживание`);
      return { transaction: this.toResponseDto(result), created: true };
    } catch (error: unknown) {
      // Обработка unique violation (P2002) - параллельный запрос уже создал запись
      if (this.isUniqueConstraintError(error)) {
        const concurrent = await this.prisma.transaction.findUnique({
          where: { network_txHash: { network, txHash } },
        });

        if (concurrent) {
          this.logger.debug(`Транзакция ${txHash} (${network}) создана параллельным запросом`);
          return { transaction: this.toResponseDto(concurrent), created: false };
        }
      }
      throw error;
    }
  }

  // Получение записи транзакции по сети и хешу
  async getTransaction(network: Network, txHash: string): Promise<TransactionResponseDto | null> {
    const record = await this.prisma.transaction.findUnique({
      where: { network_txHash: { network, txHash } },
    });
    return record ? this.toResponseDto(record) : null;
  }

  // Получение записи транзакции по ID (без блокировки, для предварительной проверки)
  async getTransactionById(id: string) {
    return await this.prisma.transaction.findUnique({ where: { id } });
  }

  // Обновление статуса и планирование следующей проверки
  // Оптимистичная блокировка через updateMany WHERE id + updatedAt
  // Если строка изменена другим воркером (count === 0), обновление пропускается
  // Счетчики используют Prisma increment для атомарности
  async updateStatusAndScheduleNext(
    transactionId: string,
    updateData: TxStatusUpdateData,
    nextRunAt?: Date,
    expectedUpdatedAt?: Date,
  ): Promise<boolean> {
    const { reorgCountIncrement, rpcErrorCountIncrement, ...fields } = updateData;

    return await this.prisma.$transaction(async (tx) => {
      // Оптимистичная блокировка: updateMany обновит только если updatedAt не изменился
      const { count } = await tx.transaction.updateMany({
        where: {
          id: transactionId,
          ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
        },
        data: {
          ...fields,
          // Атомарный инкремент счетчиков (UPDATE SET x = x + N)
          ...(reorgCountIncrement ? { reorgCount: { increment: reorgCountIncrement } } : {}),
          ...(rpcErrorCountIncrement ? { rpcErrorCount: { increment: rpcErrorCountIncrement } } : {}),
        },
      });

      if (count === 0) {
        this.logger.warn(`Транзакция ${transactionId}: stale-read обнаружен, пропуск обновления`);
        return false;
      }

      // Планирование следующей проверки только для не-terminal статусов
      if (!isTerminalStatus(updateData.status) && nextRunAt) {
        await tx.outboxJob.create({
          data: {
            type: 'TX_CHECK' as OutboxJobType,
            transactionId,
            runAt: nextRunAt,
            payload: { transactionId },
          },
        });
      }

      return true;
    });
  }

  // Проверка, является ли ошибка нарушением unique constraint (Prisma P2002)
  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === 'P2002'
    );
  }

  // Преобразование записи БД в DTO ответа
  private toResponseDto(record: {
    id: string;
    txHash: string;
    network: Network;
    status: TxStatus;
    createdAt: Date;
    updatedAt: Date;
    firstSeenAt: Date | null;
    finalizedAt: Date | null;
  }): TransactionResponseDto {
    return {
      id: record.id,
      txHash: record.txHash,
      network: record.network,
      status: record.status,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      firstSeenAt: record.firstSeenAt,
      finalizedAt: record.finalizedAt,
    };
  }
}
