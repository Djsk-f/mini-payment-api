import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { REQUEST_ID_HEADER } from '../constants/http.constants';

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = randomUUID();
    // aussi posé sur req pour que le filter d'exceptions puisse le remonter
    req.headers['x-request-id'] = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const start = Date.now();
    res.on('finish', () => {
      this.logger.log(
        `${req.method} ${req.url} ${res.statusCode} ${Date.now() - start}ms [${requestId}]`,
      );
    });

    next();
  }
}
