import { describe, expect, it } from "vitest";
import { BaseEmailPort, OutboxEmailPort, type OutgoingEmail, type SendContext } from "@/ports/email";

const NOW = new Date("2026-12-01T09:00:00Z");
const mail = (over: Partial<OutgoingEmail> = {}): OutgoingEmail => ({ run_id: "run_1", invite_id: "INV-001", kind: "invitation", to: "riya@example.com", subject: "[INV-001] Hi", body: "Hello", ...over });
const ctx = (over: Partial<SendContext> = {}): SendContext => ({ audience: "creator", optedOutEmails: [], now: NOW, ...over });

describe("OutboxEmailPort", () => {
  it("records every email with delivery=outbox and a unique Message-ID", async () => {
    const port = new OutboxEmailPort();
    const a = await port.send(mail(), ctx());
    const b = await port.send(mail(), ctx());
    expect(a.record).toMatchObject({ run_id: "run_1", invite_id: "INV-001", kind: "invitation", to: "riya@example.com", subject: "[INV-001] Hi", delivery: "outbox", error: null, created_at: NOW.toISOString() });
    expect(a.record!.provider_id).toMatch(/^<.+@outbox\.local>$/);
    expect(a.record!.id).not.toBe(b.record!.id);
    expect(a.record!.provider_id).not.toBe(b.record!.provider_id);
  });

  it("refuses to email an opted-out creator, whatever the caller says (last line of defence)", async () => {
    const port = new OutboxEmailPort();
    const r = await port.send(mail({ to: "Riya@Example.com " }), ctx({ optedOutEmails: ["riya@example.com"] }));
    expect(r).toEqual({ record: null, blocked: "opted_out" });
  });

  it("opt-out does not block the manager's own emails", async () => {
    const port = new OutboxEmailPort();
    const r = await port.send(mail({ to: "riya@example.com", kind: "escalation" }), ctx({ audience: "manager", optedOutEmails: ["riya@example.com"] }));
    expect(r.record).not.toBeNull();
  });
});

describe("live-style delivery failures", () => {
  class Flaky extends BaseEmailPort {
    readonly mode = "live" as const;
    protected readonly messageIdDomain = "x.test";
    protected retries = 2;
    calls = 0;
    constructor(private failTimes: number) {
      super();
    }
    protected async deliver(): Promise<void> {
      this.calls++;
      if (this.calls <= this.failTimes) throw new Error("smtp 421 try later");
    }
  }
  it("retries twice and then succeeds", async () => {
    const port = new Flaky(2);
    const r = await port.send(mail(), ctx());
    expect(port.calls).toBe(3);
    expect(r.record!.error).toBeNull();
    expect(r.record!.delivery).toBe("live");
  });
  it("after the retries it records the error and still returns the record", async () => {
    const port = new Flaky(99);
    const r = await port.send(mail(), ctx());
    expect(port.calls).toBe(3);
    expect(r.record!.error).toContain("smtp 421");
  });
});
