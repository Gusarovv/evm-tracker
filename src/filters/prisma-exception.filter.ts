import { type ArgumentsHost, Catch, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';

/**
 * MVP-фильтр для перехвата ошибок подключения к БД (Prisma)
 * 
 * Конвертация в HTTP 503 при критической деградации (БД недоступна)
 * Прочие исключения передаются стандартному обработчику NestJS
 */
@Catch()
export class PrismaExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (!this.isPrismaConnectionError(exception)) {
      super.catch(exception, host);
      return;
    }

    this.logger.error(
      `Ошибка подключения к БД: ${exception instanceof Error ? exception.message : String(exception)}`,
    );

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    response.status(HttpStatus.SERVICE_UNAVAILABLE).json({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message: 'Сервис временно недоступен',
      error: 'Service Unavailable',
    });
  }

  // Проверка, является ли ошибка проблемой подключения к БД (Prisma P1xxx, ECONNREFUSED)
  private isPrismaConnectionError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
      return false;
    }

    // Prisma connection errors: P1001 (can't reach), P1002 (timeout), P1008 (ops timeout), P1017 (closed)
    if ('code' in error) {
      const code = (error as { code: string }).code;
      if (code.startsWith('P1')) {
        return true;
      }
    }

    // ECONNREFUSED - PostgreSQL не отвечает
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('econnrefused') || msg.includes('connection refused') || msg.includes("can't reach")) {
        return true;
      }
    }

    return false;
  }
}
