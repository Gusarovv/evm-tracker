import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OUTBOX_PUBLISHER_QUEUE, QueueService } from '../queue.service.js';

// Количество outbox-записей за одну итерацию
const BATCH_SIZE = 100;

/**
 * Процессор публикации outbox-задач в Bull
 * Repeatable job запускается каждые 5 секунд, забирает непроцессированные outbox-записи
 * и создает соответствующие Bull-задачи
 */
@Processor(OUTBOX_PUBLISHER_QUEUE)
export class OutboxPublisherProcessor {
  private readonly logger = new Logger(OutboxPublisherProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
  ) {}

  @Process('outbox.publish')
  async handlePublish(_job: Job): Promise<void> {
    const now = new Date();

    // Весь цикл обернут в DB-транзакцию: FOR UPDATE SKIP LOCKED удерживает lock
    // до коммита, предотвращая повторный захват другими инстансами
    await this.prisma.$transaction(async (tx) => {
      const pendingJobs = await tx.$queryRaw<Array<{ id: string; transaction_id: string; run_at: Date }>>`
        SELECT id, transaction_id, run_at
        FROM outbox_jobs
        WHERE processed_at IS NULL AND run_at <= ${now}
        ORDER BY run_at ASC
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      `;

      if (pendingJobs.length === 0) {
        return;
      }

      this.logger.debug(`Обработка ${pendingJobs.length} outbox-записей`);

      for (const outboxJob of pendingJobs) {
        try {
          const delayMs = Math.max(0, outboxJob.run_at.getTime() - Date.now());

          await this.queueService.addTxCheckJob(outboxJob.transaction_id, outboxJob.id, delayMs);

          // Отметка outbox-записи как обработанной (внутри той же транзакции)
          await tx.outboxJob.update({
            where: { id: outboxJob.id },
            data: {
              processedAt: new Date(),
              attempts: { increment: 1 },
            },
          });
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          this.logger.error(`Ошибка публикации outbox-задачи ${outboxJob.id}: ${errMsg}`);

          await tx.outboxJob.update({
            where: { id: outboxJob.id },
            data: {
              attempts: { increment: 1 },
              lastError: errMsg.slice(0, 1024),
            },
          });
        }
      }
    });
  }
}
