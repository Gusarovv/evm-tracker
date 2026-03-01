import { Module } from '@nestjs/common';
import { RpcService } from './rpc.service.js';

/**
 * Модуль RPC-взаимодействия с EVM-нодами
 */
@Module({
  providers: [RpcService],
  exports: [RpcService],
})
export class RpcModule {}
