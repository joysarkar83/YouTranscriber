const buckets = new Map();

/**
 * Simple in-memory sliding-window rate limiter per user, guest, or IP.
 */
export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 30, message } = {}) {
  return (req, res, next) => {
    const key = req.user?.id || req.guestId || req.ip || "anon";
    const now = Date.now();
    const cutoff = now - windowMs;

    const timestamps = (buckets.get(key) || []).filter((t) => t > cutoff);
    if (timestamps.length >= max) {
      return res.status(429).json({
        error: message || "Too many requests. Please wait a few minutes before trying again."
      });
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    return next();
  };
}

export function clearRateLimits() {
  buckets.clear();
}
