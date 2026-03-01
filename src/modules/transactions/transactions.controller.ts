import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GetTransactionParamsDto } from './dto/get-transaction-params.dto.js';
import { TrackTransactionDto } from './dto/track-transaction.dto.js';
import { TransactionResponseDto } from './dto/transaction-response.dto.js';
import { Network } from './transaction-status.enum.js';
import { TransactionsService } from './transactions.service.js';

/**
 * Контроллер управления отслеживанием EVM-транзакций
 */
@ApiTags('Transactions')
@Controller('v1/transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Post('track')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Постановка транзакции в отслеживание',
    description:
      'Идемпотентный эндпоинт. При повторном вызове с теми же txHash+network ' +
      'возвращает существующую запись (200). При создании новой - 201.',
  })
  @ApiResponse({
    status: 201,
    description: 'Транзакция поставлена в отслеживание',
    type: TransactionResponseDto,
  })
  @ApiResponse({ status: 200, description: 'Транзакция уже отслеживается', type: TransactionResponseDto })
  @ApiResponse({ status: 400, description: 'Невалидные входные данные' })
  @ApiResponse({ status: 503, description: 'Критическая деградация (БД недоступна)' })
  async trackTransaction(
    @Body() dto: TrackTransactionDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransactionResponseDto> {
    const { transaction, created } = await this.transactionsService.trackTransaction(dto);

    if (!created) {
      res.status(HttpStatus.OK);
    }

    return transaction;
  }

  @Get(':network/:txHash')
  @ApiOperation({ summary: 'Получение текущего статуса транзакции' })
  @ApiParam({ name: 'network', enum: Network, description: 'EVM-сеть' })
  @ApiParam({ name: 'txHash', description: 'Хеш транзакции (0x + 64 hex-символа)' })
  @ApiResponse({ status: 200, description: 'Данные транзакции', type: TransactionResponseDto })
  @ApiResponse({ status: 400, description: 'Невалидные параметры пути' })
  @ApiResponse({ status: 404, description: 'Транзакция не найдена' })
  async getTransaction(@Param() params: GetTransactionParamsDto): Promise<TransactionResponseDto> {
    const result = await this.transactionsService.getTransaction(params.network, params.txHash);

    if (!result) {
      throw new NotFoundException(`Транзакция ${params.txHash} в сети ${params.network} не найдена`);
    }

    return result;
  }
}
