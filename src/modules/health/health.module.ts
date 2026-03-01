import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';

/**
 * Модуль проверки работоспособности
 */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
