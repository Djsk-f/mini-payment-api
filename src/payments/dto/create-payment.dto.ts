import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

export class CreatePaymentDto {
  // string dans le JSON : pas de perte de précision côté serveur
  @ApiProperty({
    example: '30000',
    description:
      'Montant en FCFA (entier strictement positif, format string pour la précision)',
  })
  @Transform(({ value }: { value: unknown }) => {
    if (value === undefined) return undefined;
    if (typeof value === 'string' || typeof value === 'number') {
      return String(value);
    }
    return value;
  })
  @IsString()
  @Matches(/^[1-9]\d*$/, {
    message: 'amount doit être un entier strictement positif',
  })
  amount: string;

  @ApiPropertyOptional({
    example: 'Achat produit',
    description: 'Libellé libre du paiement',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  description?: string;

  // déclencheur d'erreur en transaction — ignoré/réfusé hors dev
  @ApiPropertyOptional({
    example: false,
    description:
      'true → erreur simulée en transaction (rollback) ; refusé en 400 si NODE_ENV=production. Laisser absent pour un paiement normal.',
  })
  @IsOptional()
  @IsBoolean()
  simulateError?: boolean;
}
