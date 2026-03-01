import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsString, Matches } from 'class-validator';
import { Network } from '../transaction-status.enum.js';

/**
 * DTO path-параметров для получения статуса транзакции
 */
export class GetTransactionParamsDto {
  @ApiProperty({
    description: 'EVM-сеть',
    enum: Network,
    example: 'ethereum',
  })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEnum(Network, {
    message: `network должен быть одним из: ${Object.values(Network).join(', ')}`,
  })
  network: Network;

  @ApiProperty({
    description: 'Хеш EVM-транзакции (66 символов, hex с префиксом 0x)',
    example: '0xabc123def456789012345678901234567890123456789012345678901234abcd',
  })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @Matches(/^0x[a-f0-9]{64}$/, {
    message: 'txHash должен быть валидной hex-строкой формата 0x + 64 hex-символа',
  })
  txHash: string;
}
