import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OUTBOX_PUBLISHER_QUEUE } from '../queue.service.js';

// Максимальный возраст обработанных outbox-записей (7 дней)
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Периодическая очистка старых обработанных outbox-записей
 * Удаляет записи с processedAt старше RETENTION_MS
 */
@Processor(OUTBOX_PUBLISHER_QUEUE)
export class OutboxCleanupProcessor {
  constructor(private readonly prisma: PrismaService) {}

  private readonly logger = new Logger(OutboxCleanupProcessor.name);

  @Process('outbox.cleanup')
  async handleCleanup(_job: Job): Promise<void> {
    const cutoff = new Date(Date.now() - RETENTION_MS);

    const { count } = await this.prisma.outboxJob.deleteMany({
      where: {
        processedAt: { not: null, lt: cutoff },
      },
      // Prisma deleteMany не поддерживает limit напрямую,
      // но для MVP объём приемлем. При росте - переход на raw SQL с LIMIT
    });

    if (count > 0) {
      this.logger.log(`Очистка outbox: удалено ${count} старых записей (старше ${cutoff.toISOString()})`);
    }
  }
}
