import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { SportsType } from '@prisma/client';

export class QuickCreateUserProfileDto {
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  name: string;

  @IsOptional()
  @IsEnum(SportsType, { message: 'preferredSport must be FOOTBALL or CRICKET' })
  preferredSport?: SportsType;

  @IsOptional()
  @IsString()
  expoPushToken?: string;
}
