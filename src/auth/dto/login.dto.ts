import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class LoginDto {
  @ApiProperty({
    example: 'alice',
    description: "Nom d'utilisateur enregistré via POST /auth/register",
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    example: 'Password1',
    description: 'Mot de passe associé au compte',
  })
  @IsString()
  @IsNotEmpty()
  password: string;
}
