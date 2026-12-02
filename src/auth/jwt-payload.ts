import { TokenType } from './enums';
import { UserRole } from '../users/enums';

export interface JwtPayload {
  sub: string;
  name: string;
  type: TokenType;
  role: UserRole;
}

// forme de req.user après validation par JwtStrategy
export interface AuthUser {
  userId: string;
  name: string;
  role: UserRole;
}
