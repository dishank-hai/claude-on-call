/**
 * Circuit Breaker
 * Prevents cascading failures by stopping operations when errors exceed thresholds
 */

import type { CircuitBreakerState, CircuitBreakerConfig } from '../types';

const DEFAULT_CONFIG: CircuitBreakerConfig = {
  failureThreshold: 10,
  rollbackThreshold: 3,
  rejectionRateThreshold: 0.5, // 50%
  windowMs: 30_000, // 30 seconds
  cooldownMs: 60_000, // 1 minute
};

export class CircuitBreaker {
  private state: CircuitBreakerState;
  private config: CircuitBreakerConfig;
  private onTrip?: (state: CircuitBreakerState) => void;

  constructor(config: Partial<CircuitBreakerConfig> = {}, onTrip?: (state: CircuitBreakerState) => void) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.onTrip = onTrip;
    this.state = {
      state: 'closed',
      failureCount: 0,
      rollbackCount: 0,
      rejectionCount: 0,
      totalCount: 0,
      lastCheckAt: new Date().toISOString(),
    };
  }

  /**
   * Check if the circuit breaker allows the operation
   */
  canExecute(): boolean {
    this.checkWindowReset();

    if (this.state.state === 'open') {
      // Check if cooldown has passed
      if (this.state.openedAt) {
        const openedTime = new Date(this.state.openedAt).getTime();
        if (Date.now() - openedTime >= this.config.cooldownMs) {
          this.state.state = 'half-open';
          return true;
        }
      }
      return false;
    }

    return true;
  }

  /**
   * Record a successful operation
   */
  recordSuccess(): void {
    this.state.totalCount++;
    this.state.lastCheckAt = new Date().toISOString();

    if (this.state.state === 'half-open') {
      // Reset on success in half-open state
      this.reset();
    }
  }

  /**
   * Record a failure
   */
  recordFailure(): void {
    this.state.failureCount++;
    this.state.totalCount++;
    this.state.lastFailureAt = new Date().toISOString();
    this.state.lastCheckAt = new Date().toISOString();

    this.checkTrip();
  }

  /**
   * Record a rollback (more severe than regular failure)
   */
  recordRollback(): void {
    this.state.rollbackCount++;
    this.state.failureCount++;
    this.state.totalCount++;
    this.state.lastFailureAt = new Date().toISOString();
    this.state.lastCheckAt = new Date().toISOString();

    this.checkTrip();
  }

  /**
   * Record a rejection (approval denied)
   */
  recordRejection(): void {
    this.state.rejectionCount++;
    this.state.totalCount++;
    this.state.lastCheckAt = new Date().toISOString();

    this.checkTrip();
  }

  /**
   * Force trip the circuit breaker
   */
  trip(reason?: string): void {
    this.state.state = 'open';
    this.state.openedAt = new Date().toISOString();

    if (this.onTrip) {
      this.onTrip(this.state);
    }
  }

  /**
   * Reset the circuit breaker
   */
  reset(): void {
    this.state = {
      state: 'closed',
      failureCount: 0,
      rollbackCount: 0,
      rejectionCount: 0,
      totalCount: 0,
      lastCheckAt: new Date().toISOString(),
    };
  }

  /**
   * Get current state
   */
  getState(): CircuitBreakerState {
    return { ...this.state };
  }

  /**
   * Check if circuit should trip based on current metrics
   */
  private checkTrip(): void {
    // Already open, nothing to do
    if (this.state.state === 'open') return;

    // Check failure threshold
    if (this.state.failureCount >= this.config.failureThreshold) {
      this.trip('Failure threshold exceeded');
      return;
    }

    // Check rollback threshold
    if (this.state.rollbackCount >= this.config.rollbackThreshold) {
      this.trip('Rollback threshold exceeded');
      return;
    }

    // Check rejection rate
    if (this.state.totalCount > 0) {
      const rejectionRate = this.state.rejectionCount / this.state.totalCount;
      if (rejectionRate >= this.config.rejectionRateThreshold && this.state.totalCount >= 5) {
        this.trip('Rejection rate threshold exceeded');
        return;
      }
    }
  }

  /**
   * Reset counts if window has passed
   */
  private checkWindowReset(): void {
    const lastCheck = new Date(this.state.lastCheckAt).getTime();
    if (Date.now() - lastCheck >= this.config.windowMs) {
      // Reset counts but keep state
      this.state.failureCount = 0;
      this.state.rollbackCount = 0;
      this.state.rejectionCount = 0;
      this.state.totalCount = 0;
      this.state.lastCheckAt = new Date().toISOString();
    }
  }
}

/**
 * Global circuit breaker registry for different operation types
 */
export class CircuitBreakerRegistry {
  private breakers: Map<string, CircuitBreaker> = new Map();
  private globalOnTrip?: (name: string, state: CircuitBreakerState) => void;

  constructor(onTrip?: (name: string, state: CircuitBreakerState) => void) {
    this.globalOnTrip = onTrip;
  }

  /**
   * Get or create a circuit breaker for an operation type
   */
  get(name: string, config?: Partial<CircuitBreakerConfig>): CircuitBreaker {
    let breaker = this.breakers.get(name);

    if (!breaker) {
      breaker = new CircuitBreaker(config, (state) => {
        if (this.globalOnTrip) {
          this.globalOnTrip(name, state);
        }
      });
      this.breakers.set(name, breaker);
    }

    return breaker;
  }

  /**
   * Check if any circuit breakers are tripped
   */
  hasTripped(): boolean {
    for (const breaker of this.breakers.values()) {
      if (breaker.getState().state === 'open') {
        return true;
      }
    }
    return false;
  }

  /**
   * Get all tripped breakers
   */
  getTripped(): Array<{ name: string; state: CircuitBreakerState }> {
    const tripped: Array<{ name: string; state: CircuitBreakerState }> = [];

    for (const [name, breaker] of this.breakers) {
      const state = breaker.getState();
      if (state.state === 'open') {
        tripped.push({ name, state });
      }
    }

    return tripped;
  }

  /**
   * Reset all breakers
   */
  resetAll(): void {
    for (const breaker of this.breakers.values()) {
      breaker.reset();
    }
  }
}
