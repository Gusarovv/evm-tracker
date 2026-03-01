import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Network, TxStatus } from '../transaction-status.enum.js';

/**
 * DTO для ответа с данными транзакции и ее статусом отслеживания
 */
export class TransactionResponseDto {
  @ApiProperty({ description: 'UUID записи', example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id: string;

  @ApiProperty({ description: 'Хеш транзакции', example: '0xabc...' })
  txHash: string;

  @ApiProperty({ description: 'EVM-сеть', enum: Network, example: 'ethereum' })
  network: Network;

  @ApiProperty({
    description:
      'Статус отслеживания. PENDING - receipt не найден. ' +
      'CONFIRMED - receipt найден, блок canonical, не finalized. ' +
      'FINALIZED_SUCCESS - блок finalized, receipt.status=1. ' +
      'FINALIZED_REVERTED - блок finalized, receipt.status=0. ' +
      'FINALIZED_NOT_FOUND - мониторинг прекращен, receipt не найден за MAX_PENDING_AGE.',
    enum: TxStatus,
    example: 'PENDING',
  })
  status: TxStatus;

  @ApiProperty({ description: 'Дата создания записи' })
  createdAt: Date;

  @ApiProperty({ description: 'Дата последнего обновления записи' })
  updatedAt: Date;

  @ApiPropertyOptional({ description: 'Время первого обнаружения receipt', nullable: true })
  firstSeenAt: Date | null;

  @ApiPropertyOptional({ description: 'Время финализации транзакции', nullable: true })
  finalizedAt: Date | null;
}
