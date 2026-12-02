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
  ApiOkResponse,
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
    summary: 'Consulter son propre solde',
    description:
      '🔒 Authorize obligatoire (401 sinon). ' +
      '`id` (path) = champ **id** renvoyé par POST /auth/register — ' +
      'celui du compte connecté. ' +
      'Oui : on ne lit que **son propre solde** (ou un admin) : ' +
      "id d'un autre utilisateur → **403**. " +
      'Réponse : { userId, balance } — balance en string (FCFA).',
  })
  @ApiParam({
    name: 'id',
    example: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
    description:
      'UUID du compte = champ `id` de la réponse register (doit correspondre au JWT)',
  })
  @ApiOkResponse({
    description: 'Solde du propriétaire (ou admin)',
    schema: {
      example: {
        userId: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
        balance: '100000',
      },
    },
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
    summary: 'Historique de ses paiements (du plus récent au plus ancien)',
    description:
      '🔒 Authorize. `id` = champ `id` du register (son compte). ' +
      'Tableau de paiements. Un autre id → **403**.',
  })
  @ApiParam({
    name: 'id',
    example: '4f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
    description: 'UUID du compte = champ `id` de la réponse register',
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
