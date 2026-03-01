// Перечень статусов отслеживания транзакции
// Terminal-статусы имеют префикс FINALIZED_
export { Network, TxStatus } from '../../../generated/prisma/client.js';

// Набор terminal-статусов для проверки завершенности мониторинга
import { TxStatus } from '../../../generated/prisma/client.js';

export const TERMINAL_STATUSES: ReadonlySet<TxStatus> = new Set([
  TxStatus.FINALIZED_SUCCESS,
  TxStatus.FINALIZED_REVERTED,
  TxStatus.FINALIZED_NOT_FOUND,
]);

export function isTerminalStatus(status: TxStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}
