import { config } from '../config/env.js';

const buckets = new Map();
let totalAllowed = 0;
let totalThrottled = 0;

function cleanupExpired(now, windowMs) {
  if (buckets.size < 500) return;
  for (const [key, entry] of buckets.entries()) {
    if (now - entry.windowStart >= windowMs) {
      buckets.delete(key);
    }
  }
}

export function createRateLimiter({ keyPrefix = 'global', maxRequests = config.rateLimit.maxRequests, windowMs = config.rateLimit.windowMs } = {}) {
  return (req, res, next) => {
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'local';
    const key = `${keyPrefix}:${clientIp}`;
    const now = Date.now();

    cleanupExpired(now, windowMs);

    let entry = buckets.get(key);
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { count: 0, windowStart: now };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, maxRequests - entry.count);
    const resetSeconds = Math.ceil((entry.windowStart + windowMs - now) / 1000);

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.max(1, resetSeconds)));

    if (entry.count > maxRequests) {
      totalThrottled += 1;
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      return res.status(429).json({
        error: 'Rate limit exceeded. Please retry shortly.',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: Math.max(1, resetSeconds)
      });
    }

    totalAllowed += 1;
    return next();
  };
}

export function getRateLimitStats() {
  return {
    windowMs: config.rateLimit.windowMs,
    maxRequests: config.rateLimit.maxRequests,
    bookingMaxRequests: config.rateLimit.bookingMaxRequests,
    totalAllowed,
    totalThrottled,
    activeBuckets: buckets.size
  };
}
