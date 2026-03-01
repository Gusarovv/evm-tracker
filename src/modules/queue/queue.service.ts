import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bull';

// Названия очередей
export const TX_CHECK_QUEUE = 'tx-check';
export const OUTBOX_PUBLISHER_QUEUE = 'outbox-publisher';

/**
 * Сервис для управления Bull-очередями
 */
@Injectable()
export class QueueService {
  constructor(@InjectQueue(TX_CHECK_QUEUE) private readonly txCheckQueue: Queue) {}

  private readonly logger = new Logger(QueueService.name);

  // Добавление задачи проверки транзакции в очередь
  // jobId = outbox_jobs.id для идемпотентности (дубли подавляются Bull)
  async addTxCheckJob(transactionId: string, jobId: string, delayMs = 0): Promise<void> {
    try {
      await this.txCheckQueue.add(
        'tx-check',
        { transactionId },
        {
          jobId,
          delay: Math.max(0, delayMs),
          attempts: 1,
          // Хранение завершенных задач для дедупликации по jobId
          // Bull не сможет обнаружить дубль, если job уже удалена
          removeOnComplete: { count: 1000 },
          removeOnFail: 100,
        },
      );
      this.logger.debug(`Задача tx-check добавлена: jobId=${jobId}, delay=${delayMs}ms`);
    } catch (error) {
      // Дубликат jobId не является ошибкой (идемпотентность)
      if (error instanceof Error && error.message.includes('exists')) {
        this.logger.debug(`Задача tx-check с jobId=${jobId} уже существует (идемпотентность)`);
        return;
      }
      throw error;
    }
  }
}
