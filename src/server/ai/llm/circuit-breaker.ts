/**
 * Circuit Breaker for Upstream Gemini API Calls
 * Enforces single in-flight probe during HALF_OPEN state.
 *
 * @license Apache-2.0
 */

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownPeriodMs?: number;
}

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export class CircuitBreaker {
  private state: CircuitState = "CLOSED";
  private consecutiveFailures = 0;
  private lastFailureTime = 0;
  private halfOpenInFlight = false;
  private readonly failureThreshold: number;
  private readonly cooldownPeriodMs: number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.cooldownPeriodMs = options.cooldownPeriodMs ?? 30_000;
  }

  public canExecute(): boolean {
    if (this.state === "CLOSED") {
      return true;
    }

    if (this.state === "OPEN") {
      if (Date.now() - this.lastFailureTime >= this.cooldownPeriodMs) {
        this.state = "HALF_OPEN";
        this.halfOpenInFlight = true;
        return true;
      }
      return false;
    }

    // HALF_OPEN: permit strictly one concurrent probe request
    if (this.halfOpenInFlight) {
      return false;
    }
    this.halfOpenInFlight = true;
    return true;
  }

  public recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.halfOpenInFlight = false;
    this.state = "CLOSED";
  }

  public recordFailure(): void {
    this.consecutiveFailures++;
    this.lastFailureTime = Date.now();
    this.halfOpenInFlight = false;
    if (this.consecutiveFailures >= this.failureThreshold || this.state === "HALF_OPEN") {
      this.state = "OPEN";
    }
  }

  public getState(): CircuitState {
    return this.state;
  }

  public reset(): void {
    this.state = "CLOSED";
    this.consecutiveFailures = 0;
    this.lastFailureTime = 0;
    this.halfOpenInFlight = false;
  }
}

export const globalLLMCircuitBreaker = new CircuitBreaker();
