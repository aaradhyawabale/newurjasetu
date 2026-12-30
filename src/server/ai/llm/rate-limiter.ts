/**
 * In-Memory Sliding-Window Rate Limiter for AI Routes
 *
 * @license Apache-2.0
 */

interface RateLimitRecord {
  timestamps: number[];
}

export class SimpleRateLimiter {
  private records = new Map<string, RateLimitRecord>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests = 60, windowMs = 60000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  public check(ip: string): { allowed: boolean; remaining: number; resetMs: number } {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    let record = this.records.get(ip);
    if (!record) {
      record = { timestamps: [] };
      this.records.set(ip, record);
    }

    // Filter out timestamps outside current sliding window
    record.timestamps = record.timestamps.filter((t) => t > windowStart);

    // Prevent unbounded memory growth from spoofed client IPs
    if (this.records.size > 5000) {
      for (const [key, entry] of this.records.entries()) {
        entry.timestamps = entry.timestamps.filter((t) => t > windowStart);
        if (entry.timestamps.length === 0) {
          this.records.delete(key);
        }
        if (this.records.size <= 4000) break;
      }
      if (this.records.size > 5000) {
        const firstKey = this.records.keys().next().value;
        if (firstKey !== undefined) this.records.delete(firstKey);
      }
    }

    if (record.timestamps.length >= this.maxRequests) {
      const oldest = record.timestamps[0];
      const resetMs = Math.max(0, oldest + this.windowMs - now);
      return { allowed: false, remaining: 0, resetMs };
    }

    record.timestamps.push(now);
    return {
      allowed: true,
      remaining: this.maxRequests - record.timestamps.length,
      resetMs: this.windowMs,
    };
  }

  public reset(): void {
    this.records.clear();
  }
}

export const globalAIRouteRateLimiter = new SimpleRateLimiter(60, 60000);
export const authLoginRateLimiter = new SimpleRateLimiter(10, 60000);
export const authRegisterRateLimiter = new SimpleRateLimiter(5, 60000);
export const heavyComputeRateLimiter = new SimpleRateLimiter(30, 60000);
