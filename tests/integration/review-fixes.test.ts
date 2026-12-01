// Regression tests for defects found in the independent review.
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { stripQuotedReply } from "@/core/inbound";
import { decide } from "@/core/engine";
import { LockTimeoutError } from "@/ports/store";
import { api } from "@/lib/http";
import { OutboxEmailPort, type OutgoingEmail } from "@/ports/email";
import { NOW, cls, makeInvitation } from "../helpers/builders";
import { makeHarness, summaryEmails } from "../helpers/harness";

class SelectiveFailure extends OutboxEmailPort {
  failures = new Map<string, number>(); // kind -> how many sends of that kind still fail
  protected async deliver(email: OutgoingEmail, _id: string): Promise<void> {
    const left = this.failures.get(email.kind) ?? 0;
    if (left > 0) {
      this.failures.set(email.kind, left - 1);
      throw new Error("421 try again later");
    }
  }
}

describe("failed summaries, escalations and confirmations are re-sent, not lost", () => {
  it("a summary whose first send fails is delivered by a later tick, exactly once successfully", async () => {
    const email = new SelectiveFailure();
    email.failures.set("summary", 1);
    const h = makeHarness({ email });
    const id = (await h.upload("valid/01_official_sample.xlsx")).json.run_id;
    await h.reply({ run_id: id, invite_id: "INV-001", body: "Yes!" });
    let run = (await h.store.getRun(id))!;
    expect(run.summary_sent).toBe(true);
    expect(run.resend_queue).toHaveLength(1);
    expect(run.outbox.filter((e) => e.kind === "summary" && e.error === null)).toHaveLength(0);
    expect(await h.store.activeRunIds()).toContain(id); // a finished run with an unsent email stays on the tick list

    await h.tick(); // too soon: attempts are spaced 60 s apart
    expect((await h.store.getRun(id))!.resend_queue).toHaveLength(1);

    await h.advanceMinutes(1);
    run = (await h.store.getRun(id))!;
    expect(run.resend_queue).toEqual([]);
    const ok = summaryEmails(run).filter((e) => e.error === null);
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ subject: "Creator outreach summary", body: "INV-001 | CONFIRMED | 10000", to: "manager@example.com" });
    expect(await h.store.activeRunIds()).not.toContain(id);
    await h.advanceMinutes(10);
    expect(summaryEmails((await h.store.getRun(id))!).filter((e) => e.error === null)).toHaveLength(1); // never twice
  });

  it("an escalation whose send fails is retried; after 3 failed attempts it is recorded as given up", async () => {
    const email = new SelectiveFailure();
    email.failures.set("escalation", 99);
    const h = makeHarness({ email });
    const id = (await h.upload("valid/02_campaign_12_creators.xlsx")).json.run_id;
    await h.reply({ run_id: id, invite_id: "INV-005", body: "I need exclusivity" });
    expect((await h.store.getRun(id))!.resend_queue).toHaveLength(1);
    await h.advanceMinutes(1);
    await h.advanceMinutes(1);
    const run = (await h.store.getRun(id))!;
    expect(run.resend_queue).toEqual([]);
    expect(run.events.some((e) => e.type === "email_gave_up")).toBe(true);
    expect(run.outbox.filter((e) => e.kind === "escalation")).toHaveLength(3);
  });

  it("a creator email queued for re-send is blocked if the creator opts out meanwhile", async () => {
    const email = new SelectiveFailure();
    email.failures.set("clarification", 1);
    const h = makeHarness({ email });
    const id = (await h.upload("valid/01_official_sample.xlsx")).json.run_id;
    await h.reply({ run_id: id, invite_id: "INV-001", body: "hmm" }); // clarification fails, queued
    expect((await h.store.getRun(id))!.resend_queue).toHaveLength(1);
    await h.reply({ run_id: id, invite_id: "INV-001", body: "please stop emailing me" });
    await h.advanceMinutes(1);
    const run = (await h.store.getRun(id))!;
    expect(run.resend_queue).toEqual([]);
    expect(run.outbox.filter((e) => e.kind === "clarification" && e.error === null)).toHaveLength(0);
  });
});

describe("inbound webhook without a Message-ID", () => {
  it("every such mail is processed (no shared dedupe key), even identical text twice", async () => {
    const h = makeHarness({ withInbox: true });
    const id = (await h.upload("valid/02_campaign_12_creators.xlsx")).json.run_id;
    const post = (from: string, subject: string, text: string) =>
      h.call(h.routes.inboundPOST, new Request("http://localhost/api/inbound-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from, subject, text }) }));
    await post("riya.kapoor@example.com", "Re: [INV-001] x", "maybe");
    await post("aanya.iyer@example.com", "Re: [INV-002] x", "Yes!");
    expect((await h.run(id)).invitations.slice(0, 2).map((i) => i.status)).toEqual(["AWAITING_REPLY", "CONFIRMED"]);
    await post("riya.kapoor@example.com", "Re: [INV-001] x", "maybe"); // the same words again still count (spec: still unclear = no)
    expect((await h.run(id)).invitations[0].status).toBe("DECLINED");
  });
});

describe("stale mail", () => {
  it("mail dated before the run started is ignored; mail dated after is processed", async () => {
    const h = makeHarness({ withInbox: true });
    const up = await h.upload("valid/01_official_sample.xlsx");
    const run = await h.run(up.json.run_id);
    const created = Date.parse(run.created_at);
    h.inbox.push({ from: "riya.kapoor@example.com", subject: "Re: [INV-001] old thread", text: "Yes!", date: new Date(created - 3 * 3600_000) });
    const t = await h.tick();
    expect(t.json.inbound.handled).toBe(0);
    expect(t.json.inbound.ignored[0]).toContain("dated before this run started");
    expect((await h.run(up.json.run_id)).invitations[0].status).toBe("AWAITING_REPLY");
    h.inbox.push({ from: "riya.kapoor@example.com", subject: "Re: [INV-001] x", text: "Yes!", date: new Date(created + 60_000) });
    await h.tick();
    expect((await h.run(up.json.run_id)).invitations[0].status).toBe("CONFIRMED");
  });
});

describe("bottom-posted replies", () => {
  it("reads the reply that comes AFTER a `>` quoted block", () => {
    const raw = "On Tue, 1 Dec 2026 at 11:00, Glowleaf <team@example.com> wrote:\n> Hi Riya,\n> We are offering INR 10,000.\n\nYes, 12000 works for me.\n\nThanks,\nRiya";
    expect(stripQuotedReply(raw)).toBe("Yes, 12000 works for me.\n\nThanks,\nRiya");
  });
  it("top-posting is unchanged, and Outlook-style quoting never leaks our offer text", () => {
    expect(stripQuotedReply("Yes!\n\nOn Tue, 1 Dec 2026 at 11:00, G <t@e.com> wrote:\n> offer\n")).toBe("Yes!");
    expect(stripQuotedReply("-----Original Message-----\nFrom: Glowleaf\nSent: Tue\nWe offer INR 10,000")).toBe("");
  });
});

describe("opt-out in a late reply", () => {
  it("is remembered even when the invitation is already closed", async () => {
    const h = makeHarness();
    const id = (await h.upload("valid/01_official_sample.xlsx")).json.run_id;
    await h.reply({ run_id: id, invite_id: "INV-001", body: "no thanks" });
    const r = await h.reply({ run_id: id, invite_id: "INV-001", body: "Please stop emailing me." });
    expect(r.json).toMatchObject({ ignored: true, status: "DECLINED", opted_out: true, emails: [] });
    expect((await h.store.getRun(id))!.opted_out_emails).toEqual(["riya.kapoor@example.com"]);
  });
  it("an AI failure on a late reply does not matter: still ignored, no queue", async () => {
    const h = makeHarness();
    const id = (await h.upload("valid/01_official_sample.xlsx")).json.run_id;
    await h.reply({ run_id: id, invite_id: "INV-001", body: "no thanks" });
    h.llm.classifyImpl = async () => {
      throw new Error("down");
    };
    const r = await h.reply({ run_id: id, invite_id: "INV-001", body: "hello?" });
    expect(r.json).toMatchObject({ ignored: true, status: "DECLINED" });
    expect((await h.store.getRun(id))!.pending_replies).toEqual([]);
  });
});

describe("fractional and tiny fees", () => {
  const run = (fee: number) => decide(makeInvitation(), cls({ decision: "propose_fee", fee_amount: fee }), NOW, "x");
  it("are rounded to whole currency units, so the summary stays an integer", () => {
    expect(run(11999.5).invitation).toMatchObject({ status: "CONFIRMED", confirmed_fee: 12000 });
    expect(run(14000.4).invitation).toMatchObject({ status: "CONFIRMED", confirmed_fee: 14000 });
    const over = run(14000.5); // rounds to 14001: above max, so a counter
    expect(over.invitation.status).toBe("AWAITING_REPLY");
    expect(over.actions[0]).toMatchObject({ kind: "counter_at_max", fee: 14000 });
  });
  it("below 1 is nonsense: asks instead of confirming", () => {
    for (const fee of [0.5, 0.99, 0]) expect(run(fee).invitation.status).toBe("AWAITING_REPLY");
    expect(run(0.5).actions[0]).toMatchObject({ kind: "clarification" });
  });
});

describe("operational edges", () => {
  it("a negative or zero advance_seconds never rewinds the clock", async () => {
    const h = makeHarness();
    await h.upload("valid/01_official_sample.xlsx");
    for (const adv of [-3600, 0]) {
      const t = await h.tick({ advance_seconds: adv });
      expect(t.json.advanced_seconds).toBeUndefined();
    }
    expect(await h.store.getClockOffset()).toBe(0);
  });

  it("a lock timeout anywhere becomes a JSON 503, not a 500", async () => {
    const route = api(async () => {
      throw new LockTimeoutError("run:x");
    });
    const res = await route(new Request("http://localhost/api/x"), undefined);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("BUSY");
  });

  it("rejection notices go to at most 5 managers however many addresses the file holds", async () => {
    const wb = new ExcelJS.Workbook();
    const c = wb.addWorksheet("Creators");
    c.addRow(["creator_id", "name", "email", "niche", "standard_fee", "max_fee"]);
    c.addRow(["C001", "A", "a@example.com", "x", 100, 200]);
    const i = wb.addWorksheet("Invitations");
    i.addRow(["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"]);
    for (let n = 1; n <= 9; n++) i.addRow([`INV-${n}`, "C999", "Camp", "1 Reel", "2026-12-15", `m${n}@example.com`]);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const h = makeHarness();
    const r = await h.uploadRaw(bytes);
    expect(r.status).toBe(422);
    expect((await h.mail()).filter((m) => m.kind === "rejection_notice")).toHaveLength(5);
    expect(r.json.errors.length).toBe(9); // the API answer still lists every problem
  });
});
