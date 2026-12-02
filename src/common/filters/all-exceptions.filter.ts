import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { firstHeader } from '../utils/header.util';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const exResponse =
      exception instanceof HttpException ? exception.getResponse() : undefined;

    let message: string;
    let error: string;

    if (typeof exResponse === 'string') {
      message = exResponse;
      error = HttpStatus[status] ?? 'Error';
    } else if (exResponse && typeof exResponse === 'object') {
      const obj = exResponse as Record<string, unknown>;
      message = Array.isArray(obj.message)
        ? obj.message.join(', ')
        : typeof obj.message === 'string'
          ? obj.message
          : 'Error';
      error = typeof obj.error === 'string' ? obj.error : 'Error';
    } else {
      message =
        exception instanceof Error
          ? exception.message
          : 'Internal server error';
      error = 'InternalServerError';
    }

    if (status >= 500) {
      this.logger.error(
        `${request.method} ${request.url} -> ${status} ${message}`,
        exception instanceof Error ? exception.stack : '',
      );
    }

    const requestId = firstHeader(request.headers['x-request-id']) ?? null;

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      requestId,
      message,
      error,
    });
  }
}
