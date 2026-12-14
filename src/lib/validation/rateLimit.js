/**
 * Lightweight sliding-window rate limiter for API routes.
 * Uses an in-memory map keyed by identifier (e.g., `${route}:${userId}`).
 */

const buckets = new Map();

export function checkRateLimit(key, { limit = 30, windowMs = 60_000, now = Date.now() } = {}) {
  const timestamps = buckets.get(key) || [];
  const cutoff = now - windowMs;
  const recent = timestamps.filter((ts) => ts > cutoff);

  if (recent.length >= limit) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, recent);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec,
    };
  }

  recent.push(now);
  buckets.set(key, recent);

  return {
    allowed: true,
    remaining: Math.max(0, limit - recent.length),
    retryAfterSec: 0,
  };
}

export function resetRateLimiter() {
  buckets.clear();
}
