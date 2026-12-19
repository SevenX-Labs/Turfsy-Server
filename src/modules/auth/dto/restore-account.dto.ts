import { IsMobilePhone, IsUUID } from 'class-validator';

export class RestoreAccountDto {
  @IsMobilePhone('en-IN', {}, { message: 'Enter a valid Indian mobile number' })
  phone: string;

  @IsUUID()
  restoreToken: string;
}
