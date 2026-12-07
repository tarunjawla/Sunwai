import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const sha256 = (text: string) => createHash('sha256').update(text).digest();

/** Complaints hold phone numbers and status changes send paid SMS, so only officials get in. */
@Injectable()
export class PasscodeGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('DASHBOARD_PASSCODE');
    if (!expected) throw new ServiceUnavailableException('Dashboard passcode not set (DASHBOARD_PASSCODE)');

    const given = context.switchToHttp().getRequest<IncomingMessage>().headers['x-dashboard-passcode'];
    if (!given) throw new UnauthorizedException('Enter the dashboard passcode');
    if (!timingSafeEqual(sha256(String(given)), sha256(expected))) {
      throw new UnauthorizedException('Wrong passcode');
    }
    return true;
  }
}
