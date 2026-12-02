import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

// payload du retour opérateur simulé en local — le statut est décidé côté serveur
export class WebhookPaymentDto {
  @ApiProperty({
    example: 'PAY-A1B2C3D4',
    description: 'Référence du paiement (format PAY-XXXXXXXX)',
  })
  @IsString()
  @IsNotEmpty()
  reference: string;

  @ApiPropertyOptional({
    example: 'confirmation opérateur',
    description: 'Motif optionnel horodaté dans statusHistory',
  })
  @IsOptional()
  @IsString()
  reason?: string;
}
