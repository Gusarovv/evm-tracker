import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Block, TransactionReceipt } from 'ethers';
import { FetchRequest, JsonRpcProvider } from 'ethers';
import type { Network } from '../../../generated/prisma/client.js';
import type { NetworkConfig, NetworksConfigMap } from '../../config/networks.config.js';

// Результат запроса receipt
export interface ReceiptResult {
  status: number | null;
  blockNumber: bigint;
  blockHash: string;
  transactionIndex: number;
}

// Результат запроса блока
export interface BlockResult {
  number: bigint;
  hash: string;
}

// Timeout для RPC-запроса (ms)
const RPC_REQUEST_TIMEOUT_MS = 15_000;

// Максимальное количество параллельных RPC-запросов к одной сети
const RPC_DEFAULT_CONCURRENCY = 5;

// Простой семафор для ограничения параллелизма RPC-запросов к одной сети
class Semaphore {
  constructor(private readonly max: number) {}

  private current = 0;
  private readonly queue: (() => void)[] = [];

  async acquire(): Promise<void> {
    if (this.current < this.max) {
      this.current++;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.current++;
        resolve();
      });
    });
  }

  release(): void {
    this.current--;
    const next = this.queue.shift();
    if (next) {
      next();
    }
  }
}

/**
 * Сервис для взаимодействия с EVM RPC-нодами
 * Использует per-request timeout через FetchRequest и per-network concurrency через семафор
 */
@Injectable()
export class RpcService {
  constructor(private readonly configService: ConfigService) {
    this.networksConfig = this.configService.getOrThrow<NetworksConfigMap>('networks');
  }

  private readonly logger = new Logger(RpcService.name);
  private readonly providers = new Map<string, JsonRpcProvider>();
  private readonly semaphores = new Map<string, Semaphore>();
  private readonly networksConfig: NetworksConfigMap;

  // Получение конфигурации сети по имени
  getNetworkConfig(network: Network): NetworkConfig {
    const config = this.networksConfig[network];
    if (!config) {
      throw new Error(`Конфигурация сети ${network} не найдена`);
    }
    return config;
  }

  // Получение или создание семафора для сети
  private getSemaphore(network: Network): Semaphore {
    let sem = this.semaphores.get(network);
    if (!sem) {
      sem = new Semaphore(RPC_DEFAULT_CONCURRENCY);
      this.semaphores.set(network, sem);
    }
    return sem;
  }

  // Получение или создание провайдера для сети с timeout
  private getProvider(network: Network): JsonRpcProvider {
    const existing = this.providers.get(network);
    if (existing) {
      return existing;
    }

    const config = this.getNetworkConfig(network);
    const fetchReq = new FetchRequest(config.rpcUrl);
    fetchReq.timeout = RPC_REQUEST_TIMEOUT_MS;

    const provider = new JsonRpcProvider(fetchReq, config.chainId, {
      staticNetwork: true,
    });
    this.providers.set(network, provider);
    return provider;
  }

  // Получение receipt транзакции по хешу (с concurrency-лимитом)
  async getReceipt(network: Network, txHash: string): Promise<ReceiptResult | null> {
    const sem = this.getSemaphore(network);
    await sem.acquire();
    try {
      const provider = this.getProvider(network);
      const receipt: TransactionReceipt | null = await provider.getTransactionReceipt(txHash);

      if (!receipt) {
        return null;
      }

      return {
        status: receipt.status,
        blockNumber: BigInt(receipt.blockNumber),
        blockHash: receipt.blockHash,
        transactionIndex: receipt.index,
      };
    } finally {
      sem.release();
    }
  }

  // Получение блока по номеру или тегу (с concurrency-лимитом)
  async getBlockByNumber(network: Network, blockTag: number | string): Promise<BlockResult | null> {
    const sem = this.getSemaphore(network);
    await sem.acquire();
    try {
      const provider = this.getProvider(network);
      const block: Block | null = await provider.getBlock(blockTag);

      if (!block || block.hash === null) {
        return null;
      }

      return {
        number: BigInt(block.number),
        hash: block.hash,
      };
    } finally {
      sem.release();
    }
  }

  // Определение номера finalized-блока в зависимости от стратегии сети (с concurrency-лимитом)
  async getFinalizedBlockNumber(network: Network): Promise<bigint> {
    const config = this.getNetworkConfig(network);

    if (config.finalityStrategy === 'rpcTag') {
      const tag = config.finalityTag ?? 'finalized';
      // getBlockByNumber уже использует семафор
      const block = await this.getBlockByNumber(network, tag);
      if (!block) {
        throw new Error(`Не удалось получить ${tag} блок для сети ${network}`);
      }
      return block.number;
    }

    // Стратегия confirmations (getBlockNumber не проходит через getBlock, нужен отдельный acquire)
    const confirmations = config.finalityConfirmations ?? 12;
    const sem = this.getSemaphore(network);
    await sem.acquire();
    try {
      const provider = this.getProvider(network);
      const latestNumber = await provider.getBlockNumber();
      const finalized = BigInt(latestNumber) - BigInt(confirmations);
      return finalized > 0n ? finalized : 0n;
    } finally {
      sem.release();
    }
  }
}
