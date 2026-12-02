import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { PaymentStatus } from '../enums';

// payload du retour opérateur simulé en local
export class WebhookPaymentDto {
  @ApiProperty({
    example: 'PAY-A1B2C3D4',
    description: 'Référence du paiement (format PAY-XXXXXXXX)',
  })
  @IsString()
  @IsNotEmpty()
  reference: string;

  @ApiProperty({
    enum: PaymentStatus,
    example: PaymentStatus.COMPLETED,
    description:
      'Nouveau statut. COMPLETED débite le solde. Transitions : PENDING→PROCESSING|COMPLETED|FAILED|CANCELLED ; PROCESSING→COMPLETED|FAILED|CANCELLED ; les statuts finaux ne changent plus (400).',
  })
  @IsEnum(PaymentStatus)
  status: PaymentStatus;

  @ApiPropertyOptional({
    example: 'confirmation opérateur',
    description: 'Motif optionnel horodaté dans statusHistory',
  })
  @IsOptional()
  @IsString()
  reason?: string;
}
