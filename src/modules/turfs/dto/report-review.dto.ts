import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const REVIEW_REPORT_REASONS = [
  'SPAM',
  'OFFENSIVE',
  'HARASSMENT',
  'FALSE_INFORMATION',
  'OTHER',
] as const;

export class ReportReviewDto {
  @IsIn(REVIEW_REPORT_REASONS)
  reason: (typeof REVIEW_REPORT_REASONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  details?: string;
}
