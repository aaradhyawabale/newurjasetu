/**
 * In-Memory Rate Limiter & Global Daily Quota Ceiling for AI Routes
 * Includes periodic stale-key eviction to bound memory growth.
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
  private readonly maxTrackedKeys: number;
  private lastPruneAt = 0;

  constructor(maxRequests = 20, windowMs = 60_000, maxTrackedKeys = 5_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxTrackedKeys = maxTrackedKeys;
  }

  private prune(now: number): void {
    if (now - this.lastPruneAt < this.windowMs && this.records.size < this.maxTrackedKeys) {
      return;
    }
    this.lastPruneAt = now;
    const windowStart = now - this.windowMs;
    for (const [key, rec] of this.records.entries()) {
      rec.timestamps = rec.timestamps.filter((t) => t > windowStart);
      if (rec.timestamps.length === 0) {
        this.records.delete(key);
      }
    }
    // Hard memory cap: drop oldest entries if still oversized
    while (this.records.size >= this.maxTrackedKeys) {
      const oldestKey = this.records.keys().next().value;
      if (!oldestKey) break;
      this.records.delete(oldestKey);
    }
  }

  public check(key: string): { allowed: boolean; remaining: number; resetMs: number } {
    const now = Date.now();
    this.prune(now);

    const windowStart = now - this.windowMs;
    let record = this.records.get(key);
    if (!record) {
      record = { timestamps: [] };
      this.records.set(key, record);
    }

    record.timestamps = record.timestamps.filter((t) => t > windowStart);

    if (record.timestamps.length >= this.maxRequests) {
      const oldest = record.timestamps[0];
      return {
        allowed: false,
        remaining: 0,
        resetMs: Math.max(0, oldest + this.windowMs - now),
      };
    }

    record.timestamps.push(now);
    return {
      allowed: true,
      remaining: this.maxRequests - record.timestamps.length,
      resetMs: this.windowMs,
    };
  }

  public size(): number {
    return this.records.size;
  }

  public reset(): void {
    this.records.clear();
    this.lastPruneAt = 0;
  }
}

/**
 * In-memory UTC-day request ceiling to guard free-tier / paid API quota.
 * Note: per-process only on horizontally scaled deployments.
 */
export class DailyQuotaLimiter {
  private dayKey = "";
  private count = 0;
  private readonly defaultLimit: number;

  constructor(defaultLimit = 500) {
    this.defaultLimit = defaultLimit;
  }

  private currentUtcDay(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private getLimit(): number {
    const envVal = process.env.GEMINI_DAILY_REQUEST_LIMIT;
    if (envVal) {
      const parsed = parseInt(envVal, 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return this.defaultLimit;
  }

  public check(): { allowed: boolean; used: number; limit: number } {
    const today = this.currentUtcDay();
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.count = 0;
    }
    const limit = this.getLimit();
    if (this.count >= limit) {
      return { allowed: false, used: this.count, limit };
    }
    this.count++;
    return { allowed: true, used: this.count, limit };
  }

  public reset(): void {
    this.dayKey = "";
    this.count = 0;
  }
}

/**
 * Extracts a bounded rate-limit key without blindly trusting arbitrary header chains.
 * Uses the rightmost non-empty x-forwarded-for hop added by the edge proxy, or x-real-ip.
 */
export function extractRateLimitKey(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1].slice(0, 64);
    }
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "local-client";
}

export const globalAIRouteRateLimiter = new SimpleRateLimiter(20, 60_000);
export const globalAIDailyQuotaLimiter = new DailyQuotaLimiter(500);
export const decisionForceRefreshLimiter = new SimpleRateLimiter(5, 60 * 60_000);
