import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const RATE_LIMIT_KEY = 'celraRateLimit';

export interface RateLimitOptions {
  max: number;
  windowSec: number;
}

export const RateLimit = (max: number, windowSec = 60) =>
  SetMetadata(RATE_LIMIT_KEY, { max, windowSec } as RateLimitOptions);

/**
 * Guard giới hạn tần suất request theo IP + đường dẫn để chống spam OTP / brute-force đăng nhập.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private static readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const opts = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!opts) return true;

    const req = context.switchToHttp().getRequest();
    const forwarded = req.headers?.['x-forwarded-for'];
    const rawIp = Array.isArray(forwarded)
      ? forwarded[0]
      : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : req.ip || req.socket?.remoteAddress || 'unknown';
    const ip = String(rawIp).trim();
    const routeKey = `${req.method || 'POST'}:${req.route?.path || req.url || 'unknown'}:${ip}`;

    const now = Date.now();
    const windowMs = opts.windowSec * 1000;

    if (RateLimitGuard.buckets.size > 5000) {
      for (const [k, v] of RateLimitGuard.buckets.entries()) {
        if (v.resetAt <= now) {
          RateLimitGuard.buckets.delete(k);
        }
      }
    }

    const existing = RateLimitGuard.buckets.get(routeKey);
    if (!existing || existing.resetAt <= now) {
      RateLimitGuard.buckets.set(routeKey, { count: 1, resetAt: now + windowMs });
      return true;
    }

    if (existing.count >= opts.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      throw new HttpException(
        `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${retryAfterSec} giây.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    existing.count += 1;
    return true;
  }
}
