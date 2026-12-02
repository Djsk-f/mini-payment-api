import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { PaymentStatus } from '../enums';

// payload du retour opérateur simulé en local
export class WebhookPaymentDto {
  @IsString()
  @IsNotEmpty()
  reference: string;

  @IsEnum(PaymentStatus)
  status: PaymentStatus;

  @IsOptional()
  @IsString()
  reason?: string;
}
