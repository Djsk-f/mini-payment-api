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
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { IdempotencyKey } from '../common/decorators/idempotency-key.decorator';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { WebhookPaymentDto } from './dto/webhook-payment.dto';
import { WebhookSecretGuard } from './guards/webhook-secret.guard';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Créer un paiement en PENDING (header Idempotency-Key requis)',
  })
  create(
    @Body() dto: CreatePaymentDto,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    if (!idempotencyKey) {
      throw new BadRequestException('Header Idempotency-Key manquant');
    }
    return this.paymentsService.create(dto, idempotencyKey);
  }

  // simulation du retour opérateur : protégée par le secret, pas par le JWT
  @Post('webhook')
  @UseGuards(WebhookSecretGuard)
  @HttpCode(HttpStatus.OK)
  @ApiHeader({
    name: 'x-webhook-secret',
    description: 'Secret partagé (WEBHOOK_SECRET)',
  })
  @ApiOperation({
    summary: 'Webhook opérateur : transition de statut (débit si COMPLETED)',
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
  @ApiOperation({ summary: 'Consulter un paiement : statut et historique' })
  findByReference(@Param('reference') reference: string) {
    return this.paymentsService.findByReference(reference);
  }
}
