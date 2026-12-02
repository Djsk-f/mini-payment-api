import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshDto {
  @ApiProperty({
    example:
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0ZjhhLTFiMmMtNGQ1ZS02ZjcwLTgxOTItYTNiNGM1ZDllZjhlIiwidHlwZSI6InJlZnJlc2giLCJpYXQiOjE3MDAwMDAwMDB9.signature',
    description: 'refreshToken délivré par /auth/verify-otp ou /auth/refresh',
  })
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}
