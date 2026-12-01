// In-memory Store. For local dev and tests only: a Vercel function forgets everything between requests.

import type { OutboxEmail, Run } from "@/core/types";
import type { InboundCursor } from "./inbound";
import { KEEP, lockWith, newToken, type LockOptions, type Store } from "./store";

const inviteKey = (id: string) => id.trim().toUpperCase();

export class MemoryStore implements Store {
  readonly kind = "memory" as const;
  private runs = new Map<string, Run>();
  private recent: string[] = []; // newest first
  private active = new Set<string>();
  private byInvite = new Map<string, string[]>();
  private locks = new Map<string, { token: string; expires: number }>();
  private offset = 0;
  private idem = new Map<string, unknown>();
  private mail: OutboxEmail[] = [];
  private msgIds = new Map<string, { run_id: string; invite_id: string }>();
  private seen = new Set<string>();

  async createRun(run: Run): Promise<void> {
    this.runs.set(run.run_id, structuredClone(run));
    this.recent = [run.run_id, ...this.recent.filter((r) => r !== run.run_id)].slice(0, KEEP.runs);
    if (!run.complete || (run.resend_queue ?? []).length > 0) this.active.add(run.run_id);
    for (const inv of run.invitations) {
      const k = inviteKey(inv.invite_id);
      this.byInvite.set(k, [run.run_id, ...(this.byInvite.get(k) ?? []).filter((r) => r !== run.run_id)].slice(0, KEEP.invites));
    }
  }

  async saveRun(run: Run): Promise<void> {
    this.runs.set(run.run_id, structuredClone(run));
    if (run.complete && (run.resend_queue ?? []).length === 0) this.active.delete(run.run_id);
    else this.active.add(run.run_id);
  }

  async getRun(runId: string): Promise<Run | null> {
    const r = this.runs.get(runId);
    return r ? structuredClone(r) : null;
  }

  async getRuns(ids: string[]): Promise<(Run | null)[]> {
    return Promise.all(ids.map((id) => this.getRun(id)));
  }

  async forgetActive(runId: string): Promise<void> {
    this.active.delete(runId);
  }

  async recentRunIds(limit: number): Promise<string[]> {
    return this.recent.slice(0, limit);
  }

  async activeRunIds(): Promise<string[]> {
    return this.recent.filter((id) => this.active.has(id));
  }

  async runIdsForInvite(inviteId: string): Promise<string[]> {
    return [...(this.byInvite.get(inviteKey(inviteId)) ?? [])];
  }

  async withLock<T>(name: string, fn: () => Promise<T>, opts?: LockOptions): Promise<T> {
    const token = newToken();
    return lockWith(
      name,
      token,
      async (ttlMs) => {
        const held = this.locks.get(name);
        if (held && held.expires > Date.now()) return false;
        this.locks.set(name, { token, expires: Date.now() + ttlMs });
        return true;
      },
      async () => {
        if (this.locks.get(name)?.token === token) this.locks.delete(name);
      },
      fn,
      opts,
    );
  }

  async getClockOffset(): Promise<number> {
    return this.offset;
  }
  async addClockOffset(seconds: number): Promise<number> {
    this.offset += seconds;
    return this.offset;
  }

  async getIdem(key: string): Promise<unknown | null> {
    const v = this.idem.get(key);
    return v === undefined ? null : structuredClone(v);
  }
  async setIdem(key: string, value: unknown): Promise<void> {
    this.idem.set(key, structuredClone(value));
  }

  async appendMail(mail: OutboxEmail): Promise<void> {
    this.mail = [structuredClone(mail), ...this.mail].slice(0, KEEP.mail);
  }
  async recentMail(limit: number): Promise<OutboxEmail[]> {
    return this.mail.slice(0, limit).map((m) => structuredClone(m));
  }

  async indexMessageId(messageId: string, runId: string, inviteId: string): Promise<void> {
    this.msgIds.set(messageId, { run_id: runId, invite_id: inviteId });
  }
  async lookupMessageId(messageId: string): Promise<{ run_id: string; invite_id: string } | null> {
    return this.msgIds.get(messageId) ?? null;
  }

  async markInboundSeen(messageId: string): Promise<boolean> {
    if (this.seen.has(messageId)) return false;
    this.seen.add(messageId);
    return true;
  }

  private cursor: InboundCursor | null = null;
  async getInboundCursor(): Promise<InboundCursor | null> {
    return this.cursor ? { ...this.cursor } : null;
  }
  async setInboundCursor(cursor: InboundCursor): Promise<void> {
    this.cursor = { ...cursor };
  }
}
