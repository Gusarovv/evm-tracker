import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { appConfig, redisConfig } from './config/app.config.js';
import { networksConfig } from './config/networks.config.js';
import { HealthModule } from './modules/health/health.module.js';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { QueueModule } from './modules/queue/queue.module.js';
import { RpcModule } from './modules/rpc/rpc.module.js';
import { TransactionsModule } from './modules/transactions/transactions.module.js';

/**
 * Корневой модуль приложения
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, redisConfig, networksConfig],
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        redis: {
          host: configService.get<string>('redis.host'),
          port: configService.get<number>('redis.port'),
          password: configService.get<string>('redis.password'),
        },
      }),
    }),
    PrismaModule,
    TransactionsModule,
    RpcModule,
    QueueModule,
    HealthModule,
  ],
})
export class AppModule {}
