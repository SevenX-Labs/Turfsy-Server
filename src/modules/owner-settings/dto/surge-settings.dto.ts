import { IsBoolean, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateSurgeSettingsDto {
  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  surgeEnabled?: boolean;

  @ApiProperty({ example: 1.3, minimum: 1.0, maximum: 1.5, required: false })
  @IsOptional()
  @IsNumber()
  @Min(1.0)
  @Max(1.5)
  maxMultiplier?: number;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  calendarSurgeEnabled?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  primeEveningsEnabled?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  fridayPrimeEnabled?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  weekendSurgeEnabled?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  specialEventsEnabled?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  occupancySurgeEnabled?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  cancellationSurgeEnabled?: boolean;

  @ApiProperty({ example: false, required: false })
  @IsOptional()
  @IsBoolean()
  surgeRequireApproval?: boolean;

  @ApiProperty({ example: false, required: false })
  @IsOptional()
  @IsBoolean()
  applyToAllTurfs?: boolean;
}
