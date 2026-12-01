// Time is always read through a Clock so tests (and the demo's "advance time" buttons) can control it.

import type { Store } from "./store";

export interface Clock {
  now(): Promise<Date>;
  /** Shift the app's time forward. Used by the test controls only. */
  advance(seconds: number): Promise<void>;
}

/** Real time plus an offset held in the store (so every serverless instance agrees). */
export class StoreClock implements Clock {
  constructor(private readonly store: Store) {}
  async now(): Promise<Date> {
    return new Date(Date.now() + (await this.store.getClockOffset()) * 1000);
  }
  async advance(seconds: number): Promise<void> {
    await this.store.addClockOffset(seconds);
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
