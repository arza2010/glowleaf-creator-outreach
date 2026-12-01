// Time is always read through a Clock so tests (and the demo's "advance time" buttons) can control it.

import type { Store } from "./store";

export interface Clock {
  now(): Promise<Date>;
  /** Shift the app's time forward. Used by the test controls only. */
  advance(seconds: number): Promise<void>;
}

/** Real time plus an offset held in the store (so every serverless instance agrees). */
export class StoreClock implements Clock {
  private cached: { offset: number; at: number } | null = null;
  constructor(
    private readonly store: Store,
    private readonly cacheMs = 2000, // the offset almost never changes; do not ask Redis on every call
  ) {}
  async now(): Promise<Date> {
    if (!this.cached || Date.now() - this.cached.at > this.cacheMs) this.cached = { offset: await this.store.getClockOffset(), at: Date.now() };
    return new Date(Date.now() + this.cached.offset * 1000);
  }
  async advance(seconds: number): Promise<void> {
    const offset = await this.store.addClockOffset(seconds);
    this.cached = { offset, at: Date.now() };
  }
}

/** Fully controlled time for tests. */
export class FakeClock implements Clock {
  constructor(private current: Date = new Date("2026-12-01T09:00:00.000Z")) {}
  async now(): Promise<Date> {
    return new Date(this.current);
  }
  async advance(seconds: number): Promise<void> {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
  set(d: Date) {
    this.current = d;
  }
}
