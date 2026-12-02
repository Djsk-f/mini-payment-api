import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { CreateUserDto } from '../users/dto/create-user.dto';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { ACCESS_TOKEN_TTL, REFRESH_TOKEN_TTL } from './auth.constants';
import { LoginDto } from './dto/login.dto';
import { TokenType } from './enums';
import { JwtPayload } from './jwt-payload';
import { OtpService } from './otp.service';

export interface LoginResponse {
  challengeId: string;
  message: string;
  // présent uniquement hors production : les tests en ont besoin
  devOtp?: string;
}

export interface TokenResponse {
  userId: string;
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
}

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly otpService: OtpService,
  ) {}

  async register(dto: CreateUserDto): Promise<User> {
    return this.usersService.create(dto);
  }

  // étape 1 : mot de passe OK → OTP généré (challengeId + OTP)
  async login(dto: LoginDto): Promise<LoginResponse> {
    const user = await this.usersService.findByEmailWithPassword(dto.email);
    if (
      !user ||
      !(await this.usersService.verifyPassword(user, dto.password))
    ) {
      throw new UnauthorizedException('Identifiants invalides');
    }

    const { challengeId, otp } = await this.otpService.create(user.id);

    const response: LoginResponse = {
      challengeId,
      message: 'OTP envoyé',
    };
    if (process.env.NODE_ENV !== 'production') {
      response.devOtp = otp;
    }
    return response;
  }

  // étape 2 : OTP valide → accessToken + refreshToken
  async verifyOtp(challengeId: string, otp: string): Promise<TokenResponse> {
    const userId = await this.otpService.consume(challengeId, otp);
    const user = await this.usersService.findOne(userId);
    return this.issueTokens(user);
  }

  async refresh(refreshToken: string): Promise<TokenResponse> {
    const payload = await this.verifyRefreshToken(refreshToken);
    const user = await this.usersService.findOne(payload.sub);
    return this.issueTokens(user);
  }

  private async verifyRefreshToken(token: string): Promise<JwtPayload> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Refresh token invalide');
    }
    if (payload.type !== TokenType.Refresh) {
      throw new UnauthorizedException('Refresh token invalide');
    }
    return payload;
  }

  private async issueTokens(user: User): Promise<TokenResponse> {
    // jti unique : deux tokens émis dans la même seconde restent distincts
    const base = {
      sub: user.id,
      name: user.name,
      role: user.role,
      jti: randomUUID(),
    };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        { ...base, type: TokenType.Access },
        { expiresIn: ACCESS_TOKEN_TTL },
      ),
      this.jwtService.signAsync(
        { ...base, type: TokenType.Refresh },
        { expiresIn: REFRESH_TOKEN_TTL },
      ),
    ]);
    return { userId: user.id, accessToken, refreshToken, tokenType: 'Bearer' };
  }
}
