import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { RpcModule } from '../rpc/rpc.module.js';
import { TransactionsModule } from '../transactions/transactions.module.js';
import { OutboxCleanupProcessor } from './processors/outbox-cleanup.processor.js';
import { OutboxPublisherProcessor } from './processors/outbox-publisher.processor.js';
import { TxCheckProcessor } from './processors/tx-check.processor.js';
import { QueueInitService } from './queue-init.service.js';
import { OUTBOX_PUBLISHER_QUEUE, QueueService, TX_CHECK_QUEUE } from './queue.service.js';

/**
 * Модуль очередей Bull для асинхронной обработки задач
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: TX_CHECK_QUEUE }, { name: OUTBOX_PUBLISHER_QUEUE }),
    TransactionsModule,
    RpcModule,
  ],
  providers: [
    QueueService,
    QueueInitService,
    TxCheckProcessor,
    OutboxPublisherProcessor,
    OutboxCleanupProcessor,
  ],
  exports: [QueueService],
})
export class QueueModule {}
