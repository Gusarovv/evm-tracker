import { registerAs } from '@nestjs/config';

// Конфигурация приложения
export const appConfig = registerAs('app', () => ({
  port: Number.parseInt(process.env['PORT'] ?? '3000', 10),
  nodeEnv: process.env['NODE_ENV'] ?? 'development',
  logLevel: process.env['LOG_LEVEL'] ?? 'log',
  swaggerEnabled: process.env['SWAGGER_ENABLED'] !== 'false',
}));

// Конфигурация Redis для Bull
export const redisConfig = registerAs('redis', () => ({
  host: process.env['REDIS_HOST'] ?? 'localhost',
  port: Number.parseInt(process.env['REDIS_PORT'] ?? '6379', 10),
  password: process.env['REDIS_PASSWORD'] ?? undefined,
}));
