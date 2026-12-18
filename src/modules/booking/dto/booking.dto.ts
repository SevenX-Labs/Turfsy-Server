import {
  IsString,
  IsNotEmpty,
  IsUUID,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Min,
  Max,
  MaxLength,
  IsNumber,
} from 'class-validator';

export class CreateBookingDto {
  @IsUUID('4', { message: 'Invalid turf ID format' })
  @IsNotEmpty()
  turfId: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'bookingDate must be YYYY-MM-DD format',
  })
  bookingDate: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'startTime must be HH:MM (24hr) format',
  })
  startTime: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'endTime must be HH:MM (24hr) format',
  })
  endTime: string;

  @IsOptional()
  @IsInt({ message: 'durationMins must be an integer' })
  @Min(60, { message: 'Minimum duration is 60 minutes' })
  @Max(360, { message: 'Maximum duration is 360 minutes' })
  durationMins?: number;

  @IsIn(['FULL_ONLINE', 'HALF_ONLINE_HALF_CASH', 'FULL_CASH'], {
    message:
      'paymentType must be FULL_ONLINE, HALF_ONLINE_HALF_CASH, or FULL_CASH',
  })
  paymentType: 'FULL_ONLINE' | 'HALF_ONLINE_HALF_CASH' | 'FULL_CASH';

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Notes maximum 200 characters' })
  notes?: string;
}

export class ConfirmPaymentDto {
  @IsString()
  @IsNotEmpty({ message: 'razorpayOrderId is required' })
  razorpayOrderId: string;

  @IsString()
  @IsNotEmpty({ message: 'razorpayPaymentId is required' })
  razorpayPaymentId: string;

  @IsString()
  @IsNotEmpty({ message: 'razorpaySignature is required' })
  razorpaySignature: string;
}

export class VerifyQrDto {
  @IsString()
  @IsNotEmpty({ message: 'QR data is required' })
  qrData: string;
}

export class ManualCheckInDto {
  @IsString()
  @IsNotEmpty({ message: 'A reason is mandatory for manual check-in' })
  @IsIn(['Scanner Not Working', 'Camera Issue', 'Technical Issue', 'Other'], {
    message: 'Reason must be one of the pre-defined options',
  })
  reason: string;
}

export class RateTurfDto {
  @IsInt({ message: 'Rating must be an integer' })
  @Min(1, { message: 'Rating minimum is 1' })
  @Max(5, { message: 'Rating maximum is 5' })
  rating: number;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Review maximum 500 characters' })
  review?: string;
}

export class CancelBookingDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Reason maximum 200 characters' })
  reason?: string;
}

export class JoinWaitlistDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'bookingDate must be YYYY-MM-DD format',
  })
  bookingDate: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'startTime must be HH:MM (24hr) format',
  })
  startTime: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'endTime must be HH:MM (24hr) format',
  })
  endTime: string;
}

export class RebookBookingDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'bookingDate must be YYYY-MM-DD format',
  })
  bookingDate: string;

  @IsString()
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'startTime must be HH:MM (24hr) format',
  })
  startTime?: string;

  @IsString()
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'endTime must be HH:MM (24hr) format',
  })
  endTime?: string;

  @IsOptional()
  @IsInt({ message: 'durationMins must be an integer' })
  @Min(60, { message: 'Minimum duration is 60 minutes' })
  @Max(360, { message: 'Maximum duration is 360 minutes' })
  durationMins?: number;

  @IsOptional()
  @IsIn(['FULL_ONLINE', 'HALF_ONLINE_HALF_CASH', 'FULL_CASH'], {
    message:
      'paymentType must be FULL_ONLINE, HALF_ONLINE_HALF_CASH, or FULL_CASH',
  })
  paymentType?: 'FULL_ONLINE' | 'HALF_ONLINE_HALF_CASH' | 'FULL_CASH';
}

export class CreateOwnerWalkInDto {
  @IsUUID('4', { message: 'Invalid turf ID format' })
  @IsNotEmpty()
  turfId: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'bookingDate must be YYYY-MM-DD format',
  })
  bookingDate: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'startTime must be HH:MM (24hr) format',
  })
  startTime: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'endTime must be HH:MM (24hr) format',
  })
  endTime: string;

  @IsOptional()
  @IsInt({ message: 'durationMins must be an integer' })
  @Min(60, { message: 'Minimum duration is 60 minutes' })
  @Max(360, { message: 'Maximum duration is 360 minutes' })
  durationMins?: number;

  @IsString()
  @IsNotEmpty({ message: 'Customer name is required' })
  @MaxLength(80, { message: 'Customer name maximum 80 characters' })
  customerName: string;

  @IsString()
  @IsNotEmpty({ message: 'Customer phone is required' })
  @Matches(/^(?:\+?91|0)?[6-9]\d{9}$/, {
    message: 'Enter a valid 10-digit Indian mobile number',
  })
  customerPhone: string;

  @IsOptional()
  @IsNumber({}, { message: 'amount must be a number' })
  @Min(0, { message: 'amount cannot be negative' })
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40, { message: 'Sport maximum 40 characters' })
  sport?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Notes maximum 200 characters' })
  notes?: string;
}
