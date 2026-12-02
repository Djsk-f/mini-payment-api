import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { assertOwnerOrAdmin } from '../auth/authz.util';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../auth/jwt-payload';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { IdempotencyKey } from '../common/decorators/idempotency-key.decorator';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { WebhookPaymentDto } from './dto/webhook-payment.dto';
import { WebhookSecretGuard } from './guards/webhook-secret.guard';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiTags('4. Paiement')
  @ApiOperation({
    summary: 'Créer un paiement en PENDING (aucun débit)',
    description:
      '🔒 Authorize (le payeur = utilisateur du JWT, pas de userId dans le body). ' +
      'Header **Idempotency-Key** obligatoire : ' +
      'même clé + mêmes params → même paiement ; params différents → **409**. ' +
      'Débit plus tard via webhook COMPLETED. ' +
      'Solde insuffisant : montant > solde, puis webhook COMPLETED → **400**.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    example: 'c0a8012e-1b3d-4e5f-8a7b-9c0d1e2f3a4b',
    description:
      'Clé d idempotence (UUID recommandé) pour rejouer sans doublon',
  })
  create(
    @Body() dto: CreatePaymentDto,
    @CurrentUser() actor: AuthUser,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    if (!idempotencyKey) {
      throw new BadRequestException('Header Idempotency-Key manquant');
    }
    // le propriétaire vient du JWT : un userId dans le body est ignoré/rejeté
    return this.paymentsService.create(dto, actor.userId, idempotencyKey);
  }

  // simulation du retour opérateur : protégée par le secret, pas par le JWT
  @Post('webhook')
  @UseGuards(WebhookSecretGuard)
  @HttpCode(HttpStatus.OK)
  @ApiTags('4. Paiement')
  @ApiHeader({
    name: 'x-webhook-secret',
    required: true,
    example: 'local-webhook-secret',
    description: 'Secret partagé (WEBHOOK_SECRET, défaut local)',
  })
  @ApiOperation({
    summary: 'Webhook opérateur : transition de statut (débit si COMPLETED)',
    description:
      'Pas de JWT — seulement **x-webhook-secret** (`local-webhook-secret`). ' +
      'Enchaînez PENDING → PROCESSING (optionnel) → COMPLETED pour débiter. ' +
      'FAILED / CANCELLED finalisent sans débit. ' +
      'Déjà finalisé → 400. Solde insuffisant au COMPLETED → 400, ' +
      'statut et solde inchangés. Référence inconnue → 404.',
  })
  webhook(@Body() dto: WebhookPaymentDto) {
    return this.paymentsService.transition(
      dto.reference,
      dto.status,
      dto.reason,
    );
  }

  @Get(':reference')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiTags('5. Détail du paiement')
  @ApiOperation({
    summary: 'Consulter un paiement : statut actuel + historique',
    description:
      '🔒 Authorize. `reference` = champ reference de POST /payments (ex. PAY-A1B2C3D4). ' +
      'Réponse : amount, status, statusHistory [{status, changedAt, reason}]. ' +
      'Propriétaire ou admin — 403 sinon.',
  })
  @ApiParam({
    name: 'reference',
    example: 'PAY-A1B2C3D4',
    description: 'Référence renvoyée par POST /payments',
  })
  async findByReference(
    @Param('reference') reference: string,
    @CurrentUser() actor: AuthUser,
  ) {
    const payment = await this.paymentsService.findByReference(reference);
    assertOwnerOrAdmin(actor, payment.userId);
    return payment;
  }
}
