import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import { firstHeader } from '../utils/header.util';

// Express lowercase les noms de headers entrants
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest<Request>();
    return firstHeader(request.headers['idempotency-key']);
  },
);
