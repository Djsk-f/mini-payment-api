import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({
    example: 'alice@example.com',
    description: 'Email unique — identifiant de login',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'alice',
    description: "Pseudo d'affichage (non unique)",
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    example: 'Password1',
    description: 'Mot de passe en clair (haché bcrypt côté serveur)',
  })
  @IsString()
  @IsNotEmpty()
  password: string;

  // number|string → string : la précision n'est perdue que si le client
  // envoie déjà un JSON number non sûr ; les gros montants partent en string
  @ApiPropertyOptional({
    example: '100000',
    description: 'Solde initial en FCFA (entier ≥ 0, format string)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === undefined) return undefined;
    if (typeof value === 'string' || typeof value === 'number') {
      return String(value);
    }
    return value;
  })
  @IsString()
  @Matches(/^(0|[1-9]\d*)$/, {
    message: 'initialBalance doit être un entier positif ou nul',
  })
  initialBalance?: string;
}
