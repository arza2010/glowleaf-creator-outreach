// The Store interface: where runs live (spec section 11). Memory for dev and tests, Redis in production.
// Also the lock helper: every mutation of a run happens under a per-run lock.

import type { OutboxEmail, Run } from "@/core/types";
import type { InboundCursor } from "./inbound";

export class LockTimeoutError extends Error {
  constructor(name: string) {
    super(`Could not get the lock "${name}" in time`);
    this.name = "LockTimeoutError";
  }
}

export interface LockOptions {
  ttlMs?: number; // how long a held lock lives if its owner dies (default 20 s)
  waitMs?: number; // how long to wait for someone else's lock (default 15 s)
}

export interface Store {
  readonly kind: "memory" | "redis";

  /** Save a brand-new run and index it (recent list, active set, invite-ID index). */
  createRun(run: Run): Promise<void>;
  /** Save changes to an existing run. Keeps the active set in step with `run.complete`. */
  saveRun(run: Run): Promise<void>;
  getRun(runId: string): Promise<Run | null>;
  /** Several runs in ONE round trip (Redis MGET). Missing runs come back as null. */
  getRuns(ids: string[]): Promise<(Run | null)[]>;
  recentRunIds(limit: number): Promise<string[]>; // newest first
  activeRunIds(): Promise<string[]>; // runs that are not complete (or still owe an email), in no particular order
  /** Drop a run id that no longer exists from the active set. */
  forgetActive(runId: string): Promise<void>;
  runIdsForInvite(inviteId: string): Promise<string[]>; // newest first

  withLock<T>(name: string, fn: () => Promise<T>, opts?: LockOptions): Promise<T>;

  getClockOffset(): Promise<number>;
  addClockOffset(seconds: number): Promise<number>;

  getIdem(key: string): Promise<unknown | null>;
  setIdem(key: string, value: unknown): Promise<void>;

  /** Every email the app ever recorded, newest first (includes rejection notices that belong to no run). */
  appendMail(mail: OutboxEmail): Promise<void>;
  recentMail(limit: number): Promise<OutboxEmail[]>;

  /** Remember an outbound Message-ID so a reply's In-Reply-To can be routed to the right run and invitation. */
  indexMessageId(messageId: string, runId: string, inviteId: string): Promise<void>;
  lookupMessageId(messageId: string): Promise<{ run_id: string; invite_id: string } | null>;

  /** True the first time a given inbound Message-ID is seen, false afterwards. */
  markInboundSeen(messageId: string): Promise<boolean>;

  /** How far the mailbox poller has read (IMAP UID cursor). */
  getInboundCursor(): Promise<InboundCursor | null>;
  setInboundCursor(cursor: InboundCursor): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Shared lock loop for both stores. `tryAcquire` returns true if it got the lock. */
export async function lockWith<T>(
  name: string,
  token: string,
  tryAcquire: (ttlMs: number) => Promise<boolean>,
  release: () => Promise<void>,
  fn: () => Promise<T>,
  opts: LockOptions = {},
): Promise<T> {
  const ttlMs = opts.ttlMs ?? 20_000;
  const waitMs = opts.waitMs ?? 15_000;
  const deadline = Date.now() + waitMs;
  let attempt = 0;
  while (!(await tryAcquire(ttlMs))) {
    if (Date.now() >= deadline) throw new LockTimeoutError(name);
    attempt++;
    await sleep(Math.min(250, 20 + attempt * 15) + Math.random() * 20);
  }
  void token;
  try {
    return await fn();
  } finally {
    await release().catch(() => undefined);
  }
}

export function newToken(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export const KEEP = { runs: 100, mail: 300, invites: 25, seenIds: 2000 } as const;
