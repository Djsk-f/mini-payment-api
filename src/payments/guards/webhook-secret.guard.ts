import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { firstHeader } from '../../common/utils/header.util';

export const WEBHOOK_SECRET_DEFAULT = 'local-webhook-secret';

// protège uniquement POST /payments/webhook : header x-webhook-secret
@Injectable()
export class WebhookSecretGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const provided = firstHeader(req.headers['x-webhook-secret']);
    const expected = this.config.get<string>(
      'WEBHOOK_SECRET',
      WEBHOOK_SECRET_DEFAULT,
    );
    if (!provided || !secretsMatch(provided, expected)) {
      throw new UnauthorizedException('Secret webhook invalide');
    }
    return true;
  }
}

// comparaison à temps constant : évite le timing attack sur le secret
function secretsMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
