import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bull';
import { OUTBOX_PUBLISHER_QUEUE } from './queue.service.js';

// Периодичность запуска outbox-publisher (мс)
const OUTBOX_PUBLISH_INTERVAL_MS = 5_000;

// Периодичность очистки старых outbox-записей (мс, 1 час)
const OUTBOX_CLEANUP_INTERVAL_MS = 3_600_000;

/**
 * Регистрация repeatable-задач при старте модуля
 */
@Injectable()
export class QueueInitService implements OnModuleInit {
  constructor(@InjectQueue(OUTBOX_PUBLISHER_QUEUE) private readonly outboxQueue: Queue) {}

  private readonly logger = new Logger(QueueInitService.name);

  async onModuleInit() {
    // Удаление устаревших repeatable-задач
    const existingRepeatableJobs = await this.outboxQueue.getRepeatableJobs();
    for (const job of existingRepeatableJobs) {
      await this.outboxQueue.removeRepeatableByKey(job.key);
    }

    // Регистрация repeatable-задачи outbox.publish
    await this.outboxQueue.add(
      'outbox.publish',
      {},
      {
        repeat: { every: OUTBOX_PUBLISH_INTERVAL_MS },
        removeOnComplete: true,
        removeOnFail: 10,
      },
    );

    // Регистрация repeatable-задачи outbox.cleanup
    await this.outboxQueue.add(
      'outbox.cleanup',
      {},
      {
        repeat: { every: OUTBOX_CLEANUP_INTERVAL_MS },
        removeOnComplete: true,
        removeOnFail: 5,
      },
    );

    this.logger.log(
      `Repeatable-задачи зарегистрированы: outbox.publish (${OUTBOX_PUBLISH_INTERVAL_MS}ms), outbox.cleanup (${OUTBOX_CLEANUP_INTERVAL_MS}ms)`,
    );
  }
}
