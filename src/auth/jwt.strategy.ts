import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { JWT_SECRET_DEFAULT } from './auth.constants';
import { TokenType } from './enums';
import { JwtPayload } from './jwt-payload';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET', JWT_SECRET_DEFAULT),
    });
  }

  // un refresh token ne doit jamais ouvrir une route protégée
  validate(payload: JwtPayload) {
    if (payload.type !== TokenType.Access) {
      throw new UnauthorizedException();
    }
    // rôle servi aux guards d'autorisation (owner/admin)
    return { userId: payload.sub, name: payload.name, role: payload.role };
  }
}
