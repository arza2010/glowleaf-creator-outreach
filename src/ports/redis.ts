// Redis Store (Upstash REST). This is what production uses: Vercel functions keep no memory between requests.
// Key layout follows docs/03 "Persistence layout", plus a few helper keys. Everything expires after 14 days.

import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import type { OutboxEmail, Run } from "@/core/types";
import type { InboundCursor } from "./inbound";
import { KEEP, lockWith, newToken, type LockOptions, type Store } from "./store";

const TTL_SECONDS = 14 * 24 * 3600;
const RELEASE_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/** The small part of the Redis client we use. The Upstash client satisfies it; tests supply a fake. */
export interface RedisLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: string, opts?: { ex?: number; px?: number; nx?: boolean }): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  lpush(key: string, ...values: string[]): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  lrange(key: string, start: number, stop: number): Promise<unknown[]>;
  sadd(key: string, ...members: string[]): Promise<unknown>;
  srem(key: string, ...members: string[]): Promise<unknown>;
  smembers(key: string): Promise<unknown[]>;
  mget(...keys: string[]): Promise<unknown[]>;
  expire(key: string, seconds: number): Promise<unknown>;
  incrby(key: string, by: number): Promise<number>;
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

const hash = (s: string) => createHash("sha1").update(s).digest("hex");
const inviteKey = (id: string) => `invite:${id.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "_").slice(0, 80)}`;

/** Upstash returns JSON-looking strings already parsed; accept both shapes. */
function decode<T>(v: unknown): T | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

export class RedisStore implements Store {
  readonly kind = "redis" as const;
  constructor(private readonly r: RedisLike) {}

  static fromEnv(url: string, token: string): RedisStore {
    return new RedisStore(new Redis({ url, token }) as unknown as RedisLike);
  }

  async createRun(run: Run): Promise<void> {
    await this.r.set(`run:${run.run_id}`, JSON.stringify(run), { ex: TTL_SECONDS });
    await this.r.lpush("runs:recent", run.run_id);
    await this.r.ltrim("runs:recent", 0, KEEP.runs - 1);
    if (!run.complete || (run.resend_queue ?? []).length > 0) await this.r.sadd("runs:active", run.run_id);
    // One round trip per invite ID, all in parallel (15 invitations should not mean 45 sequential calls).
    await Promise.all(
      run.invitations.map(async (inv) => {
        const k = inviteKey(inv.invite_id);
        await this.r.lpush(k, run.run_id);
        await this.r.ltrim(k, 0, KEEP.invites - 1);
        await this.r.expire(k, TTL_SECONDS);
      }),
    );
  }

  async saveRun(run: Run): Promise<void> {
    await this.r.set(`run:${run.run_id}`, JSON.stringify(run), { ex: TTL_SECONDS });
    if (run.complete && (run.resend_queue ?? []).length === 0) await this.r.srem("runs:active", run.run_id);
    else await this.r.sadd("runs:active", run.run_id);
  }

  async getRun(runId: string): Promise<Run | null> {
    return decode<Run>(await this.r.get(`run:${runId}`));
  }

  async getRuns(ids: string[]): Promise<(Run | null)[]> {
    if (ids.length === 0) return [];
    const rows = await this.r.mget(...ids.map((id) => `run:${id}`)); // one command for all of them
    return rows.map((x) => decode<Run>(x));
  }

  async forgetActive(runId: string): Promise<void> {
    await this.r.srem("runs:active", runId);
  }

  async recentRunIds(limit: number): Promise<string[]> {
    return ((await this.r.lrange("runs:recent", 0, Math.max(0, limit - 1))) as unknown[]).map(String);
  }

  async activeRunIds(): Promise<string[]> {
    return ((await this.r.smembers("runs:active")) as unknown[]).map(String); // one command
  }

  async runIdsForInvite(inviteId: string): Promise<string[]> {
    return ((await this.r.lrange(inviteKey(inviteId), 0, KEEP.invites - 1)) as unknown[]).map(String);
  }

  async withLock<T>(name: string, fn: () => Promise<T>, opts?: LockOptions): Promise<T> {
    const key = `lock:${name.slice(0, 150)}`;
    const token = newToken();
    return lockWith(
      name,
      token,
      async (ttlMs) => (await this.r.set(key, token, { nx: true, px: ttlMs })) === "OK",
      async () => {
        await this.r.eval(RELEASE_SCRIPT, [key], [token]);
      },
      fn,
      opts,
    );
  }

  async getClockOffset(): Promise<number> {
    const v = await this.r.get("clock:offset");
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  async addClockOffset(seconds: number): Promise<number> {
    const n = await this.r.incrby("clock:offset", Math.round(seconds));
    await this.r.expire("clock:offset", TTL_SECONDS);
    return n;
  }

  async getIdem(key: string): Promise<unknown | null> {
    return decode<unknown>(await this.r.get(`idem:${hash(key)}`));
  }
  async setIdem(key: string, value: unknown): Promise<void> {
    await this.r.set(`idem:${hash(key)}`, JSON.stringify(value), { ex: 24 * 3600 });
  }

  async appendMail(mail: OutboxEmail): Promise<void> {
    await this.r.lpush("mail:log", JSON.stringify(mail));
    await this.r.ltrim("mail:log", 0, KEEP.mail - 1);
    await this.r.expire("mail:log", TTL_SECONDS);
  }
  async recentMail(limit: number): Promise<OutboxEmail[]> {
    const rows = (await this.r.lrange("mail:log", 0, Math.max(0, limit - 1))) as unknown[];
    return rows.map((x) => decode<OutboxEmail>(x)).filter((x): x is OutboxEmail => x !== null);
  }

  async indexMessageId(messageId: string, runId: string, inviteId: string): Promise<void> {
    await this.r.set(`msgid:${hash(messageId)}`, JSON.stringify({ run_id: runId, invite_id: inviteId }), { ex: TTL_SECONDS });
  }
  async lookupMessageId(messageId: string): Promise<{ run_id: string; invite_id: string } | null> {
    return decode<{ run_id: string; invite_id: string }>(await this.r.get(`msgid:${hash(messageId)}`));
  }

  async markInboundSeen(messageId: string): Promise<boolean> {
    return (await this.r.set(`inseen:${hash(messageId)}`, "1", { nx: true, ex: TTL_SECONDS })) === "OK";
  }

  async getInboundCursor(): Promise<InboundCursor | null> {
    return decode<InboundCursor>(await this.r.get("inbound:cursor"));
  }
  async setInboundCursor(cursor: InboundCursor): Promise<void> {
    await this.r.set("inbound:cursor", JSON.stringify(cursor), { ex: TTL_SECONDS });
  }
}
