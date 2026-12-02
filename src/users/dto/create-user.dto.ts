import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @MinLength(8, {
    message: 'le mot de passe doit contenir au moins 8 caractères',
  })
  @Matches(/^(?=.*[A-Za-z])(?=.*\d)/, {
    message: 'le mot de passe doit contenir au moins une lettre et un chiffre',
  })
  password: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  initialBalance?: number;
}
