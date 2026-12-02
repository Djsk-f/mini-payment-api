import { TokenType } from './enums';

export interface JwtPayload {
  sub: string;
  name: string;
  type: TokenType;
}
