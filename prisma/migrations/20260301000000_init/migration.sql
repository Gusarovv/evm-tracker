-- CreateEnum
CREATE TYPE "Network" AS ENUM ('ethereum', 'polygon', 'bsc', 'arbitrum', 'optimism', 'avalanche', 'base');

-- CreateEnum
CREATE TYPE "TxStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FINALIZED_SUCCESS', 'FINALIZED_REVERTED', 'FINALIZED_NOT_FOUND');

-- CreateEnum
CREATE TYPE "OutboxJobType" AS ENUM ('TX_CHECK');

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tx_hash" VARCHAR(66) NOT NULL,
    "network" "Network" NOT NULL,
    "status" "TxStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "first_seen_at" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3),
    "finalized_at" TIMESTAMP(3),
    "receipt_block_number" BIGINT,
    "receipt_block_hash" VARCHAR(66),
    "receipt_tx_index" INTEGER,
    "receipt_status" INTEGER,
    "reorg_count" INTEGER NOT NULL DEFAULT 0,
    "rpc_error_count" INTEGER NOT NULL DEFAULT 0,
    "last_rpc_error_at" TIMESTAMP(3),
    "last_rpc_error_code" VARCHAR(64),
    "last_rpc_error_message" VARCHAR(512),
    "next_check_at" TIMESTAMP(3),

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" "OutboxJobType" NOT NULL,
    "transaction_id" UUID NOT NULL,
    "run_at" TIMESTAMP(3) NOT NULL,
    "payload" JSONB,
    "processed_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(1024),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "transactions_network_tx_hash_key" ON "transactions"("network", "tx_hash");

-- CreateIndex
CREATE INDEX "transactions_status_updated_at_idx" ON "transactions"("status", "updated_at");

-- CreateIndex
CREATE INDEX "transactions_next_check_at_idx" ON "transactions"("next_check_at");

-- CreateIndex
CREATE INDEX "transactions_network_status_idx" ON "transactions"("network", "status");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_jobs_transaction_id_run_at_type_key" ON "outbox_jobs"("transaction_id", "run_at", "type");

-- CreateIndex
CREATE INDEX "outbox_jobs_processed_at_run_at_idx" ON "outbox_jobs"("processed_at", "run_at");

-- AddForeignKey
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
