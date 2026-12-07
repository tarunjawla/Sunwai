import type { IncomingMessage } from 'node:http';
import { RateLimiter } from './rate-limit.js';

const from = (ip: string) => ({ headers: { 'x-real-ip': ip }, socket: {} }) as unknown as IncomingMessage;

describe('RateLimiter', () => {
  afterEach(() => vi.useRealTimers());

  it('limits each visitor separately and resets after a minute', () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(2);
    expect([1, 2, 3].map(() => limiter.allow(from('a')))).toEqual([true, true, false]);
    expect(limiter.allow(from('b'))).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(limiter.allow(from('a'))).toBe(true);
  });
});
