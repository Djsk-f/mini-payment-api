import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches } from 'class-validator';

export class VerifyOtpDto {
  @ApiProperty({
    example: '3f8a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8',
    description: 'challengeId renvoyé par POST /auth/login',
  })
  @IsUUID()
  challengeId: string;

  // OTP numérique à 6 chiffres, y compris les zéros de tête
  @ApiProperty({
    example: '123456',
    description:
      'Code OTP à 6 chiffres (devOtp en environnement non-production)',
  })
  @IsString()
  @Matches(/^\d{6}$/, { message: "l'OTP doit contenir exactement 6 chiffres" })
  otp: string;
}
