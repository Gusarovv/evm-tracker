import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import type { Transaction } from '../../../../generated/prisma/client.js';
import { TxStatus } from '../../../../generated/prisma/client.js';
import type { NetworkConfig } from '../../../config/networks.config.js';
import { RpcErrorType, classifyRpcError } from '../../rpc/rpc-error.classifier.js';
import { type ReceiptResult, RpcService } from '../../rpc/rpc.service.js';
import { isTerminalStatus } from '../../transactions/transaction-status.enum.js';
import { TransactionsService } from '../../transactions/transactions.service.js';
import { TX_CHECK_QUEUE } from '../queue.service.js';

// Payload задачи проверки транзакции
interface TxCheckPayload {
  transactionId: string;
}

// Контекст проверки: состояние транзакции, конфиг сети, метка времени
interface CheckContext {
  tx: Transaction;
  networkConfig: NetworkConfig;
  now: Date;
  expectedUpdatedAt: Date;
}

// Fallback-интервалы backoff при отсутствии конфигурации сети (ms)
const CONFIG_MISSING_INITIAL_MS = 30_000;
const CONFIG_MISSING_MAX_MS = 600_000;

/**
 * Процессор проверки статуса EVM-транзакции
 * Один "тик" выполняет получение receipt, проверку canonical/finalized и обновление БД
 * Повышает эффективность в сравнении с “глобальным сканером всех транзакций”
 *
 * Почему именно так:
 * * Нельзя заранее знать, когда tx станет terminal
 * * Воркер делает короткий “тик” и завершается, а не висит долгим процессом
 * * Следующий тик записывается атомарно вместе с обновлением статуса (через outbox), поэтому после падений ничего не теряется
 */
@Processor(TX_CHECK_QUEUE)
export class TxCheckProcessor {
  constructor(
    private readonly transactionsService: TransactionsService,
    private readonly rpcService: RpcService,
  ) {}

  private readonly logger = new Logger(TxCheckProcessor.name);

  @Process('tx-check')
  async handleCheck(job: Job<TxCheckPayload>): Promise<void> {
    const { transactionId } = job.data;

    // Загрузка записи транзакции (без блокировки, RPC вне DB-транзакции)
    // Оптимистичная проверка updatedAt при записи защитит от stale-read
    const tx = await this.transactionsService.getTransactionById(transactionId);
    if (!tx) {
      this.logger.warn(`Транзакция ${transactionId} не найдена в БД`);
      return;
    }

    // Сохранение updatedAt для оптимистичной проверки при записи
    const expectedUpdatedAt = tx.updatedAt;

    // Завершенные транзакции не проверяются
    if (isTerminalStatus(tx.status)) {
      this.logger.debug(`Транзакция ${tx.txHash} уже в terminal-статусе: ${tx.status}`);
      return;
    }

    // Получение конфигурации сети
    // При отсутствии конфигурации мониторинг не останавливается:
    // перепланирование с backoff как при permanent RPC-ошибке
    let networkConfig: NetworkConfig;
    try {
      networkConfig = this.rpcService.getNetworkConfig(tx.network);
    } catch {
      this.logger.error(
        `Конфигурация сети ${tx.network} не найдена для транзакции ${tx.txHash}, перепланирование с backoff`,
      );

      const backoffMs = this.calculateRpcErrorBackoff(
        tx.rpcErrorCount,
        CONFIG_MISSING_INITIAL_MS,
        CONFIG_MISSING_MAX_MS,
      );
      const nextRunAt = new Date(Date.now() + backoffMs);

      await this.transactionsService.updateStatusAndScheduleNext(
        tx.id,
        {
          status: tx.status,
          rpcErrorCountIncrement: 1,
          lastRpcErrorAt: new Date(),
          lastRpcErrorCode: 'CONFIG_MISSING',
          lastRpcErrorMessage: `Конфигурация сети ${tx.network} не найдена`,
          nextCheckAt: nextRunAt,
        },
        nextRunAt,
        expectedUpdatedAt,
      );
      return;
    }

    const now = new Date();
    const ctx: CheckContext = { tx, networkConfig, now, expectedUpdatedAt };

    // RPC-запросы вне DB-транзакции (не удерживать соединение)
    let receipt: ReceiptResult | null = null;
    let isCanonical = false;
    let finalizedBlockNumber = 0n;

    try {
      receipt = await this.rpcService.getReceipt(tx.network, tx.txHash);

      if (receipt) {
        // Проверка canonical: блок на высоте receipt.blockNumber должен иметь тот же hash
        const block = await this.rpcService.getBlockByNumber(tx.network, Number(receipt.blockNumber));
        isCanonical = block !== null && block.hash === receipt.blockHash;
      }

      finalizedBlockNumber = await this.rpcService.getFinalizedBlockNumber(tx.network);
    } catch (error) {
      await this.handleRpcError(ctx, error);
      return;
    }

    // Вычисление нового состояния
    await this.processCheckResult(ctx, receipt, isCanonical, finalizedBlockNumber);
  }

  // Обработка результата проверки и обновление состояния
  private async processCheckResult(
    ctx: CheckContext,
    receipt: ReceiptResult | null,
    isCanonical: boolean,
    finalizedBlockNumber: bigint,
  ): Promise<void> {
    const { tx, networkConfig, now, expectedUpdatedAt } = ctx;

    if (!receipt) {
      await this.handleNoReceipt(ctx);
      return;
    }

    if (!isCanonical) {
      await this.handleReorg(ctx);
      return;
    }

    // Receipt найден и canonical
    const isFinalized = receipt.blockNumber <= finalizedBlockNumber;

    if (isFinalized) {
      // Блок финализирован - определение финального статуса
      let finalStatus: TxStatus;
      if (receipt.status === 1) {
        finalStatus = TxStatus.FINALIZED_SUCCESS;
      } else if (receipt.status === 0) {
        finalStatus = TxStatus.FINALIZED_REVERTED;
      } else {
        // receipt.status === null (отсутствует) - нельзя
        // интерпретировать без явных правил. Сохранение receiptStatus=null,
        // продолжение мониторинга в CONFIRMED до получения явного статуса
        this.logger.warn(
          `Транзакция ${tx.txHash}: блок finalized, но receipt.status=${receipt.status} (не 0/1), продолжение мониторинга`,
        );

        const nextRunAt = new Date(now.getTime() + networkConfig.polling.confirmedMs);
        await this.transactionsService.updateStatusAndScheduleNext(
          tx.id,
          {
            status: TxStatus.CONFIRMED,
            receiptBlockNumber: receipt.blockNumber,
            receiptBlockHash: receipt.blockHash,
            receiptTxIndex: receipt.transactionIndex,
            receiptStatus: receipt.status,
            firstSeenAt: tx.firstSeenAt ?? now,
            lastSeenAt: now,
            nextCheckAt: nextRunAt,
          },
          nextRunAt,
          expectedUpdatedAt,
        );
        return;
      }

      this.logger.log(`Транзакция ${tx.txHash} финализирована: ${finalStatus} (блок ${receipt.blockNumber})`);

      await this.transactionsService.updateStatusAndScheduleNext(
        tx.id,
        {
          status: finalStatus,
          receiptBlockNumber: receipt.blockNumber,
          receiptBlockHash: receipt.blockHash,
          receiptTxIndex: receipt.transactionIndex,
          receiptStatus: receipt.status,
          firstSeenAt: tx.firstSeenAt ?? now,
          lastSeenAt: now,
          finalizedAt: now,
          nextCheckAt: null,
        },
        undefined,
        expectedUpdatedAt,
      );
      return;
    }

    // Confirmed, но не finalized
    this.logger.debug(
      `Транзакция ${tx.txHash} confirmed в блоке ${receipt.blockNumber}, ожидание finalization`,
    );

    const nextRunAt = new Date(now.getTime() + networkConfig.polling.confirmedMs);
    await this.transactionsService.updateStatusAndScheduleNext(
      tx.id,
      {
        status: TxStatus.CONFIRMED,
        receiptBlockNumber: receipt.blockNumber,
        receiptBlockHash: receipt.blockHash,
        receiptTxIndex: receipt.transactionIndex,
        receiptStatus: receipt.status,
        firstSeenAt: tx.firstSeenAt ?? now,
        lastSeenAt: now,
        nextCheckAt: nextRunAt,
      },
      nextRunAt,
      expectedUpdatedAt,
    );
  }

  // Обработка отсутствия receipt
  private async handleNoReceipt(ctx: CheckContext): Promise<void> {
    const { tx, networkConfig, now, expectedUpdatedAt } = ctx;
    const age = now.getTime() - tx.createdAt.getTime();

    // Превышение максимального возраста ожидания
    if (age > networkConfig.polling.maxPendingAgeMs) {
      this.logger.log(
        `Транзакция ${tx.txHash} не найдена за ${networkConfig.polling.maxPendingAgeMs}ms, завершение мониторинга`,
      );

      await this.transactionsService.updateStatusAndScheduleNext(
        tx.id,
        {
          status: TxStatus.FINALIZED_NOT_FOUND,
          finalizedAt: now,
          nextCheckAt: null,
          receiptBlockNumber: null,
          receiptBlockHash: null,
          receiptTxIndex: null,
          receiptStatus: null,
        },
        undefined,
        expectedUpdatedAt,
      );
      return;
    }

    // Reorg: ранее receipt был, теперь нет
    const wasConfirmed = tx.status === TxStatus.CONFIRMED || tx.receiptBlockNumber !== null;

    const reorgIncrement = wasConfirmed ? 1 : 0;
    if (wasConfirmed) {
      this.logger.warn(`Транзакция ${tx.txHash}: receipt пропал (возможный reorg), reorgCount++`);
    }

    // Экспоненциальный backoff для pending
    const nextDelayMs = this.calculatePendingDelay(age, networkConfig);
    const nextRunAt = new Date(now.getTime() + nextDelayMs);

    await this.transactionsService.updateStatusAndScheduleNext(
      tx.id,
      {
        status: TxStatus.PENDING,
        reorgCountIncrement: reorgIncrement,
        receiptBlockNumber: wasConfirmed ? null : tx.receiptBlockNumber,
        receiptBlockHash: wasConfirmed ? null : tx.receiptBlockHash,
        receiptTxIndex: wasConfirmed ? null : undefined,
        receiptStatus: wasConfirmed ? null : undefined,
        nextCheckAt: nextRunAt,
      },
      nextRunAt,
      expectedUpdatedAt,
    );
  }

  // Обработка reorg (blockHash mismatch)
  private async handleReorg(ctx: CheckContext): Promise<void> {
    const { tx, networkConfig, now, expectedUpdatedAt } = ctx;
    this.logger.warn(`Транзакция ${tx.txHash}: blockHash mismatch (reorg), сброс в PENDING`);

    const age = now.getTime() - tx.createdAt.getTime();
    const nextDelayMs = this.calculatePendingDelay(age, networkConfig);
    const nextRunAt = new Date(now.getTime() + nextDelayMs);

    await this.transactionsService.updateStatusAndScheduleNext(
      tx.id,
      {
        status: TxStatus.PENDING,
        reorgCountIncrement: 1,
        receiptBlockNumber: null,
        receiptBlockHash: null,
        receiptTxIndex: null,
        receiptStatus: null,
        nextCheckAt: nextRunAt,
      },
      nextRunAt,
      expectedUpdatedAt,
    );
  }

  // Обработка RPC-ошибки: не менять статус, запланировать retry с backoff
  private async handleRpcError(ctx: CheckContext, error: unknown): Promise<void> {
    const { tx, networkConfig, now, expectedUpdatedAt } = ctx;
    const classified = classifyRpcError(error);

    this.logger.warn(
      `RPC-ошибка для ${tx.txHash}: ${classified.type} [${classified.code}] ${classified.message}`,
    );

    if (classified.type === RpcErrorType.PERMANENT) {
      this.logger.error(`Перманентная RPC-ошибка для ${tx.txHash}: проверка конфигурации сети`);
    }

    // Backoff для RPC-ошибок с jitter
    const backoffMs = this.calculateRpcErrorBackoff(
      tx.rpcErrorCount,
      networkConfig.polling.rpcErrorInitialMs,
      networkConfig.polling.rpcErrorMaxMs,
    );
    const nextRunAt = new Date(now.getTime() + backoffMs);

    await this.transactionsService.updateStatusAndScheduleNext(
      tx.id,
      {
        status: tx.status,
        rpcErrorCountIncrement: 1,
        lastRpcErrorAt: now,
        lastRpcErrorCode: classified.code.slice(0, 64),
        lastRpcErrorMessage: classified.message.slice(0, 512),
        nextCheckAt: nextRunAt,
      },
      nextRunAt,
      expectedUpdatedAt,
    );
  }

  // Экспоненциальный backoff для pending: чем дольше ждем, тем реже проверяем
  private calculatePendingDelay(ageMs: number, config: NetworkConfig): number {
    const { pendingInitialMs, pendingMaxMs } = config.polling;
    // Количество удвоений на основе возраста транзакции
    const doublings = Math.floor(ageMs / pendingInitialMs);
    const delay = Math.min(pendingInitialMs * 2 ** Math.min(doublings, 20), pendingMaxMs);
    // Jitter: +/- 20%
    const jitter = delay * 0.2 * (Math.random() * 2 - 1);
    return Math.max(pendingInitialMs, Math.round(delay + jitter));
  }

  // Экспоненциальный backoff для RPC-ошибок
  private calculateRpcErrorBackoff(errorCount: number, initialMs: number, maxMs: number): number {
    const delay = Math.min(initialMs * 2 ** Math.min(errorCount, 20), maxMs);
    // Jitter: +/- 25%
    const jitter = delay * 0.25 * (Math.random() * 2 - 1);
    return Math.max(initialMs, Math.round(delay + jitter));
  }
}
