import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiOperation,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiTags,
} from '@nestjs/swagger';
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
      'Inscrit un utilisateur. **Notez le champ `id`** de la réponse : ' +
      "c'est l'UUID à utiliser dans `/users/{id}/balance` et `/users/{id}/payments`. " +
      'Ensuite : POST /auth/login → verify-otp pour obtenir le JWT.',
  })
  @ApiCreatedResponse({
    description:
      'Compte créé — copiez `id` pour les routes /users/{id}/… ; login via `email`',
    schema: {
      example: {
        id: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
        email: 'alice@example.com',
        name: 'alice',
        balance: '100000',
        role: 'USER',
        createdAt: '2026-12-02T16:00:00.000Z',
      },
    },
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
      'Répond `{ challengeId, devOtp }` hors production. ' +
      'Copiez ces deux valeurs pour l’étape suivante (verify-otp). ' +
      'L’OTP dure 10 min, 5 essais max.',
  })
  @ApiOkResponse({
    description: 'Challenge OTP (devOtp visible hors production)',
    schema: {
      example: {
        challengeId: '3f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
        message: 'OTP envoyé',
        devOtp: '123456',
      },
    },
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiTags('2. Authentification')
  @ApiOperation({
    summary: 'Étape 2b — OTP → accessToken + refreshToken + userId',
    description:
      'Body : challengeId + devOtp (de l’étape login). ' +
      'Réponse : **userId** (pour `/users/{id}/…`), **accessToken** → bouton Authorize ' +
      '(sans préfixe Bearer), refreshToken pour POST /auth/refresh. ' +
      'Sans Authorize, les routes 🔒 renvoient 401.',
  })
  @ApiOkResponse({
    description: 'userId + tokens JWT — collez accessToken dans Authorize',
    schema: {
      example: {
        userId: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
        accessToken:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0ZjhhLTFiMmMtNGQ1ZS…',
        refreshToken:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0ZjhhLTFiMmMtNGQ1ZS…',
        tokenType: 'Bearer',
      },
    },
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
      'Échange un refreshToken contre de nouveaux tokens (userId + accessToken + refreshToken). ' +
      'Un accessToken ne peut pas servir de refreshToken (et inversement).',
  })
  @ApiOkResponse({
    description: 'Nouveaux tokens + userId',
    schema: {
      example: {
        userId: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
        accessToken:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0ZjhhLTFiMmMtNGQ1ZS…',
        refreshToken:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0ZjhhLTFiMmMtNGQ1ZS…',
        tokenType: 'Bearer',
      },
    },
  })
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }
}
