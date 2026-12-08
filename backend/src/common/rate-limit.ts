import { HttpException, HttpStatus, type CanActivate } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';

const WINDOW_MS = 60_000;

/**
 * Requests a minute allowed from one internet address. Kept high because a
 * whole venue or office shares one address on its Wi-Fi: at a hackathon,
 * judges and other teams trying the app at once all count against it.
 * Override with RATE_LIMIT_PER_IP on the server.
 */
export const PER_IP = Number(process.env.RATE_LIMIT_PER_IP) || 300;

/** Counts requests per key (visitor IP by default) and refuses more than `perMinute`. Kept in memory: we run one server. */
export class RateLimiter {
  private counts = new Map<string, number>();
  private resetAt = 0;

  constructor(private readonly perMinute: number) {}

  allow(req: IncomingMessage): boolean {
    return this.allowKey(clientIp(req));
  }

  allowKey(key: string): boolean {
    const now = Date.now();
    if (now >= this.resetAt) {
      this.counts.clear();
      this.resetAt = now + WINDOW_MS;
    }
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return count <= this.perMinute;
  }
}

function clientIp(req: IncomingMessage): string {
  // Railway's proxy puts the visitor's address in X-Real-IP.
  return String(req.headers['x-real-ip'] ?? req.socket.remoteAddress);
}

const tooMany = () =>
  new HttpException('Too many requests, try again in a minute', HttpStatus.TOO_MANY_REQUESTS);

/** Guard for HTTP routes: `@UseGuards(rateLimit(PER_IP))`. */
export function rateLimit(perMinute: number): CanActivate {
  const limiter = new RateLimiter(perMinute);
  return {
    canActivate(context) {
      if (limiter.allow(context.switchToHttp().getRequest<IncomingMessage>())) return true;
      throw tooMany();
    },
  };
}

/**
 * Guard that limits each conversation (body.conversationId) on its own, so one
 * runaway client can't use up the shared per-address allowance. Requests that
 * start a new conversation have no id yet and are only limited per address.
 */
export function rateLimitPerConversation(perMinute: number): CanActivate {
  const limiter = new RateLimiter(perMinute);
  return {
    canActivate(context) {
      const req = context.switchToHttp().getRequest<IncomingMessage & { body?: { conversationId?: unknown } }>();
      const id = req.body?.conversationId;
      if (typeof id !== 'string' || limiter.allowKey(id)) return true;
      throw tooMany();
    },
  };
}
