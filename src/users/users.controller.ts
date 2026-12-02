import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { assertAdmin, assertOwnerOrAdmin } from '../auth/authz.util';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../auth/jwt-payload';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaymentsService } from '../payments/payments.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UsersService } from './users.service';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly paymentsService: PaymentsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiTags('1. Compte')
  @ApiOperation({
    summary: 'Créer un compte (admin uniquement)',
    description:
      "Réservé au rôle ADMIN (token admin). L'inscription publique reste " +
      "POST /auth/register. Mêmes champs que l'inscription publique.",
  })
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: AuthUser) {
    assertAdmin(actor);
    return this.usersService.create(dto);
  }

  @Get(':id/balance')
  @ApiTags('3. Profil et solde')
  @ApiOperation({
    summary: 'Consulter le solde d un utilisateur',
    description:
      'Retourne { userId, balance }. Propriétaire (JWT) ou admin uniquement — ' +
      "403 si un autre utilisateur tente l'accès.",
  })
  @ApiParam({
    name: 'id',
    example: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
    description: 'UUID de l utilisateur',
  })
  async getBalance(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ) {
    // propriétaire via JWT ou admin — jamais confiance à un userId client
    assertOwnerOrAdmin(actor, id);
    return this.usersService.getBalance(id);
  }

  @Get(':id/payments')
  @ApiTags('6. Historique')
  @ApiOperation({
    summary: 'Historique des paiements (du plus récent au plus ancien)',
    description:
      'Tableau de paiements de l utilisateur. Propriétaire ou admin — 403 sinon.',
  })
  @ApiParam({
    name: 'id',
    example: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
    description: 'UUID de l utilisateur',
  })
  async listPayments(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ) {
    assertOwnerOrAdmin(actor, id);
    await this.usersService.findOne(id);
    return this.paymentsService.findByUser(id);
  }
}
