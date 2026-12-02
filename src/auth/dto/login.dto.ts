import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

export class LoginDto {
  @ApiProperty({
    example: 'alice@example.com',
    description: 'Email du compte (clé unique) — pas le name',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'Password1',
    description: 'Mot de passe associé au compte',
  })
  @IsString()
  @IsNotEmpty()
  password: string;
}
