import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { PrismaExceptionFilter } from './filters/prisma-exception.filter.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);
  const { httpAdapter } = app.get(HttpAdapterHost);
  const logger = new Logger('Bootstrap');

  // Глобальная валидация DTO
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: false,
    }),
  );

  // Глобальный фильтр: Prisma connection errors -> HTTP 503,
  // прочие исключения -> стандартный обработчик NestJS (JSON)
  app.useGlobalFilters(new PrismaExceptionFilter(httpAdapter));

  // Swagger
  const swaggerEnabled = configService.get<boolean>('app.swaggerEnabled', true);
  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('EVM Transaction Tracker')
      .setDescription(
        'Сервис отслеживания EVM-транзакций. ' +
          'Принимает txHash + network, периодически проверяет статус через RPC, ' +
          'пока транзакция не достигнет terminal-статуса (FINALIZED_*).',
      )
      .setVersion('1.0')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
    logger.log('Swagger доступен на /docs');
  }

  const port = configService.get<number>('app.port', 3000);
  await app.listen(port);
  logger.log(`Приложение запущено на порту ${port}`);
}

bootstrap();
