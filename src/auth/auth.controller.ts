import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CreateUserDto } from '../users/dto/create-user.dto';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';

// tags numérotés = ordre du parcours recruteur dans Swagger UI
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiTags('1. Compte')
  @ApiOperation({
    summary: 'Étape 1 — Créer un compte',
    description:
      'Inscrit un utilisateur (nom, mot de passe, solde initial optionnel). ' +
      'Réponse : id UUID, name, balance (string), role, createdAt. ' +
      'Utilisez ensuite POST /auth/login pour obtenir les tokens.',
  })
  register(@Body() dto: CreateUserDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiTags('2. Authentification')
  @ApiOperation({
    summary: 'Étape 2a — Login : mot de passe → challengeId + OTP',
    description:
      'Vérifie les identifiants et génère un OTP 6 chiffres (10 min, 5 essais). ' +
      'Hors production, devOtp est renvoyé dans la réponse pour faciliter les tests. ' +
      "En production, l'OTP est envoyé hors bande.",
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiTags('2. Authentification')
  @ApiOperation({
    summary: 'Étape 2b — OTP → accessToken + refreshToken',
    description:
      'Échange le challengeId + OTP contre un accessToken (15 min) et un refreshToken (7 j). ' +
      "Collez l'accessToken dans Authorize (Bearer) pour les routes protégées.",
  })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto.challengeId, dto.otp);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiTags('2. Authentification')
  @ApiOperation({
    summary: 'Étape 2c — Renouveler les tokens',
    description:
      'Échange un refreshToken contre de nouveaux tokens. ' +
      'Un accessToken ne peut pas servir de refreshToken (et inversement).',
  })
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }
}
