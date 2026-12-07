import { HttpException, HttpStatus, type CanActivate } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';

const WINDOW_MS = 60_000;

/** Counts requests per visitor IP and refuses more than `perMinute`. Kept in memory: we run one server. */
export class RateLimiter {
  private counts = new Map<string, number>();
  private resetAt = 0;

  constructor(private readonly perMinute: number) {}

  allow(req: IncomingMessage): boolean {
    const now = Date.now();
    if (now >= this.resetAt) {
      this.counts.clear();
      this.resetAt = now + WINDOW_MS;
    }
    // Railway's proxy puts the visitor's address in X-Real-IP.
    const ip = String(req.headers['x-real-ip'] ?? req.socket.remoteAddress);
    const count = (this.counts.get(ip) ?? 0) + 1;
    this.counts.set(ip, count);
    return count <= this.perMinute;
  }
}

/** Guard for HTTP routes: `@UseGuards(rateLimit(30))`. */
export function rateLimit(perMinute: number): CanActivate {
  const limiter = new RateLimiter(perMinute);
  return {
    canActivate(context) {
      if (limiter.allow(context.switchToHttp().getRequest<IncomingMessage>())) return true;
      throw new HttpException('Too many requests, try again in a minute', HttpStatus.TOO_MANY_REQUESTS);
    },
  };
}
