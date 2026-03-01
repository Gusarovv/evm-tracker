import { registerAs } from '@nestjs/config';
import type { Network } from '../../generated/prisma/client.js';

// Стратегия определения финализации блока
export type FinalityStrategy = 'rpcTag' | 'confirmations';

// Конфигурация polling-интервалов для сети
export interface NetworkPollingConfig {
  pendingInitialMs: number;
  pendingMaxMs: number;
  confirmedMs: number;
  rpcErrorInitialMs: number;
  rpcErrorMaxMs: number;
  maxPendingAgeMs: number;
}

// Конфигурация одной EVM-сети
export interface NetworkConfig {
  chainId: number;
  rpcUrl: string;
  finalityStrategy: FinalityStrategy;
  finalityTag?: string;
  finalityConfirmations?: number;
  polling: NetworkPollingConfig;
}

// Тип конфигурации всех сетей
export type NetworksConfigMap = Partial<Record<Network, NetworkConfig>>;

// Значения по умолчанию для polling
const DEFAULT_POLLING: NetworkPollingConfig = {
  pendingInitialMs: 15_000,
  pendingMaxMs: 300_000,
  confirmedMs: 15_000,
  rpcErrorInitialMs: 5_000,
  rpcErrorMaxMs: 600_000,
  maxPendingAgeMs: 86_400_000,
};

// Загрузка и валидация конфигурации сетей из переменной окружения
export const networksConfig = registerAs('networks', (): NetworksConfigMap => {
  const raw = process.env['NETWORKS_CONFIG'];
  if (!raw) {
    throw new Error('NETWORKS_CONFIG не задана. Укажите JSON-конфигурацию сетей.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('NETWORKS_CONFIG содержит невалидный JSON.');
  }

  const result: NetworksConfigMap = {};

  for (const [networkKey, value] of Object.entries(parsed)) {
    const cfg = value as Record<string, unknown>;

    if (!cfg['rpcUrl'] || typeof cfg['rpcUrl'] !== 'string') {
      throw new Error(`Сеть ${networkKey}: отсутствует или некорректен rpcUrl.`);
    }
    if (!cfg['chainId'] || typeof cfg['chainId'] !== 'number') {
      throw new Error(`Сеть ${networkKey}: отсутствует или некорректен chainId.`);
    }
    const finalityStrategy = cfg['finalityStrategy'] as FinalityStrategy;
    if (finalityStrategy !== 'rpcTag' && finalityStrategy !== 'confirmations') {
      throw new Error(`Сеть ${networkKey}: finalityStrategy должен быть "rpcTag" или "confirmations".`);
    }
    if (finalityStrategy === 'confirmations' && typeof cfg['finalityConfirmations'] !== 'number') {
      throw new Error(`Сеть ${networkKey}: для стратегии "confirmations" требуется finalityConfirmations.`);
    }

    const pollingRaw = (cfg['polling'] ?? {}) as Partial<NetworkPollingConfig>;

    result[networkKey as Network] = {
      chainId: cfg['chainId'] as number,
      rpcUrl: cfg['rpcUrl'] as string,
      finalityStrategy,
      finalityTag: (cfg['finalityTag'] as string) ?? 'finalized',
      finalityConfirmations: cfg['finalityConfirmations'] as number | undefined,
      polling: { ...DEFAULT_POLLING, ...pollingRaw },
    };
  }

  if (Object.keys(result).length === 0) {
    throw new Error('NETWORKS_CONFIG не содержит ни одной сети.');
  }

  return result;
});
