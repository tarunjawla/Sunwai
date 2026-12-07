import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PasscodeGuard } from './passcode.guard.js';

function check(expected: string | undefined, given?: string) {
  const guard = new PasscodeGuard({ get: () => expected } as unknown as ConfigService);
  const headers = given === undefined ? {} : { 'x-dashboard-passcode': given };
  return guard.canActivate({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext);
}

describe('PasscodeGuard', () => {
  it('lets the right passcode in', () => expect(check('secret', 'secret')).toBe(true));
  it('refuses a wrong passcode', () => expect(() => check('secret', 'nope')).toThrow('Wrong passcode'));
  it('refuses a missing passcode', () => expect(() => check('secret')).toThrow('Enter the dashboard passcode'));
  it('stays closed when no passcode is configured', () => expect(() => check(undefined, '')).toThrow('not set'));
});
