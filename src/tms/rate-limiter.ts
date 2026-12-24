import { realClock, type Clock } from './clock.ts';

export type Priority = 'live' | 'background';

export interface LimiterOptions {
  limit?: number;
  windowMs?: number;
  /** Calls per window that background work must leave free for live chats. */
  reservedForLive?: number;
  clock?: Clock;
}

/**
 * Sliding-window limiter: at most `limit` calls start in any `windowMs`.
 * Live chats go first; polling can never use the reserved calls.
 */
export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly reserved: number;
  private readonly clock: Clock;
  private starts: number[] = [];
  private blockedUntil = 0;
  private queues: Record<Priority, (() => void)[]> = { live: [], background: [] };
  private pumping = false;

  constructor(options: LimiterOptions = {}) {
    this.limit = options.limit ?? 30;
    this.windowMs = options.windowMs ?? 60_000;
    this.reserved = options.reservedForLive ?? 10;
    this.clock = options.clock ?? realClock;
    if (this.reserved >= this.limit) throw new Error('reservedForLive must be below limit');
  }

  acquire(priority: Priority = 'live'): Promise<void> {
    return new Promise((resolve) => {
      this.queues[priority].push(resolve);
      void this.pump();
    });
  }

  /** The server sent a 429, so nothing may start until its wait is over. */
  pauseFor(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.clock.now() + ms);
  }

  private async pump(): Promise<void> {
    // Always try now, so a live call can start while background work is waiting.
    let wait = this.startAllowed();
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (wait > 0) {
        // Recheck at least once a second: a live call may be allowed sooner than a background one.
        await this.clock.sleep(Math.min(wait, 1_000));
        wait = this.startAllowed();
      }
    } finally {
      this.pumping = false;
    }
  }

  /** Starts every call allowed right now. Returns the wait for the next one, or 0 if none are queued. */
  private startAllowed(): number {
    while (this.queues.live.length + this.queues.background.length > 0) {
      const wait = this.startNext();
      if (wait > 0) return wait;
    }
    return 0;
  }

  /** Starts one call and returns 0, or returns how long to wait. */
  private startNext(): number {
    const now = this.clock.now();
    if (now < this.blockedUntil) return this.blockedUntil - now;
    this.starts = this.starts.filter((t) => t > now - this.windowMs);

    const priority: Priority = this.queues.live.length > 0 ? 'live' : 'background';
    const allowed = priority === 'live' ? this.limit : this.limit - this.reserved;
    if (this.starts.length < allowed) {
      this.starts.push(now);
      this.queues[priority].shift()!();
      return 0;
    }
    // Wait until enough old calls leave the window to drop below `allowed`.
    const mustExpire = this.starts[this.starts.length - allowed]!;
    return mustExpire + this.windowMs - now + 1;
  }
}
