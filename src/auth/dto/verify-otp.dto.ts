import { IsString, IsUUID, Matches } from 'class-validator';

export class VerifyOtpDto {
  @IsUUID()
  challengeId: string;

  // OTP numérique à 6 chiffres, y compris les zéros de tête
  @IsString()
  @Matches(/^\d{6}$/, { message: "l'OTP doit contenir exactement 6 chiffres" })
  otp: string;
}
