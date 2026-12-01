// One contract test, run against both stores (the Redis one through a fake client).
import { describe, expect, it } from "vitest";
import { LockTimeoutError, type Store } from "@/ports/store";
import { MemoryStore } from "@/ports/memory";
import { RedisStore } from "@/ports/redis";
import type { OutboxEmail } from "@/core/types";
import { FakeRedis } from "../helpers/fake-redis";
import { makeRun } from "../helpers/builders";

const makers: [string, () => Store][] = [
  ["memory", () => new MemoryStore()],
  ["redis (fake client)", () => new RedisStore(new FakeRedis())],
];

const mail = (id: string): OutboxEmail => ({ id, run_id: "r", invite_id: "INV-001", kind: "invitation", to: "a@b.co", subject: "s", body: "b", created_at: "2026-12-01T00:00:00Z", delivery: "outbox", provider_id: `<${id}@x>`, error: null });

for (const [name, make] of makers) {
  describe(`Store contract: ${name}`, () => {
    it("creates, reads back, and saves runs without aliasing", async () => {
      const s = make();
      const run = { ...makeRun(2), run_id: "run_a" };
      await s.createRun(run);
      const got = await s.getRun("run_a");
      expect(got).toEqual(run);
      got!.invitations[0].status = "DECLINED";
      expect((await s.getRun("run_a"))!.invitations[0].status).toBe("AWAITING_REPLY");
      await s.saveRun({ ...run, version: 5 });
      expect((await s.getRun("run_a"))!.version).toBe(5);
      expect(await s.getRun("missing")).toBeNull();
    });

    it("lists recent runs newest first and tracks active (incomplete) runs", async () => {
      const s = make();
      for (const id of ["run_1", "run_2", "run_3"]) await s.createRun({ ...makeRun(1), run_id: id });
      expect(await s.recentRunIds(10)).toEqual(["run_3", "run_2", "run_1"]);
      expect(await s.recentRunIds(2)).toEqual(["run_3", "run_2"]);
      expect((await s.activeRunIds()).sort()).toEqual(["run_1", "run_2", "run_3"]); // order is not promised: it is one cheap read
      await s.saveRun({ ...makeRun(1), run_id: "run_2", complete: true });
      expect((await s.activeRunIds()).sort()).toEqual(["run_1", "run_3"]);
    });

    it("reads several runs in one call, with nulls for missing ones, and can forget a dead id", async () => {
      const s = make();
      await s.createRun({ ...makeRun(1), run_id: "run_a" });
      await s.createRun({ ...makeRun(1), run_id: "run_b" });
      const rows = await s.getRuns(["run_b", "run_missing", "run_a"]);
      expect(rows.map((r) => r?.run_id ?? null)).toEqual(["run_b", null, "run_a"]);
      expect(await s.getRuns([])).toEqual([]);
      await s.forgetActive("run_a");
      expect(await s.activeRunIds()).toEqual(["run_b"]);
    });

    it("indexes invite IDs per run, newest first, case-insensitively", async () => {
      const s = make();
      await s.createRun({ ...makeRun(2), run_id: "run_1" });
      await s.createRun({ ...makeRun(1), run_id: "run_2" });
      expect(await s.runIdsForInvite("INV-001")).toEqual(["run_2", "run_1"]);
      expect(await s.runIdsForInvite(" inv-002 ")).toEqual(["run_1"]);
      expect(await s.runIdsForInvite("INV-999")).toEqual([]);
    });

    it("a lock serialises concurrent work: no lost updates", async () => {
      const s = make();
      let counter = 0;
      await Promise.all(
        Array.from({ length: 12 }, () =>
          s.withLock("run:x", async () => {
            const seen = counter;
            await new Promise((r) => setTimeout(r, 5));
            counter = seen + 1;
          }),
        ),
      );
      expect(counter).toBe(12);
    });

    it("different lock names do not block each other", async () => {
      const s = make();
      const order: string[] = [];
      await Promise.all([
        s.withLock("a", async () => { await new Promise((r) => setTimeout(r, 30)); order.push("a"); }),
        s.withLock("b", async () => { order.push("b"); }),
      ]);
      expect(order).toEqual(["b", "a"]);
    });

    it("a waiter that runs out of patience gets LockTimeoutError, and the lock is released after errors", async () => {
      const s = make();
      const holder = s.withLock("busy", () => new Promise((r) => setTimeout(r, 150)));
      await expect(s.withLock("busy", async () => 1, { waitMs: 40 })).rejects.toBeInstanceOf(LockTimeoutError);
      await holder;
      await expect(s.withLock("boom", async () => { throw new Error("x"); })).rejects.toThrow("x");
      await expect(s.withLock("boom", async () => 7)).resolves.toBe(7);
    });

    it("a dead owner's lock expires after its TTL", async () => {
      const s = make();
      const stuck = s.withLock("dead", () => new Promise(() => undefined), { ttlMs: 30 });
      void stuck;
      await new Promise((r) => setTimeout(r, 10));
      await expect(s.withLock("dead", async () => "ok", { waitMs: 500 })).resolves.toBe("ok");
    });

    it("clock offset accumulates", async () => {
      const s = make();
      expect(await s.getClockOffset()).toBe(0);
      expect(await s.addClockOffset(3600)).toBe(3600);
      expect(await s.addClockOffset(60)).toBe(3660);
      expect(await s.getClockOffset()).toBe(3660);
    });

    it("idempotency, mail log, message-id index, inbound dedupe and cursor", async () => {
      const s = make();
      expect(await s.getIdem("k")).toBeNull();
      await s.setIdem("k", { a: 1 });
      expect(await s.getIdem("k")).toEqual({ a: 1 });

      await s.appendMail(mail("e1"));
      await s.appendMail(mail("e2"));
      expect((await s.recentMail(10)).map((m) => m.id)).toEqual(["e2", "e1"]);

      await s.indexMessageId("<abc@x>", "run_1", "INV-001");
      expect(await s.lookupMessageId("<abc@x>")).toEqual({ run_id: "run_1", invite_id: "INV-001" });
      expect(await s.lookupMessageId("<nope@x>")).toBeNull();

      expect(await s.markInboundSeen("<m1>")).toBe(true);
      expect(await s.markInboundSeen("<m1>")).toBe(false);

      expect(await s.getInboundCursor()).toBeNull();
      await s.setInboundCursor({ uid_validity: "1", uid: 42 });
      expect(await s.getInboundCursor()).toEqual({ uid_validity: "1", uid: 42 });
    });
  });
}
