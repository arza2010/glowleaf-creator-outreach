import { describe, expect, it } from "vitest";
import { decide } from "@/core/engine";
import { buildThread, lastCreatorReply, nextStep, runActivity } from "@/core/thread";
import type { OutboxEmail, Run } from "@/core/types";
import { NOW, at, cls, makeRun } from "../helpers/builders";

const mail = (over: Partial<OutboxEmail>): OutboxEmail => ({
  id: "em_1", run_id: "run_test", invite_id: "INV-001", kind: "invitation", to: "c1@example.com",
  subject: "[INV-001] Collaboration invite", body: "Hi", created_at: NOW.toISOString(), delivery: "live", provider_id: null, error: null, ...over,
});

function runWith(reply: string, c: Parameters<typeof cls>[0], mins = 10): Run {
  const run = makeRun(1);
  const res = decide(run.invitations[0], cls(c), at(NOW, mins), reply);
  return { ...run, invitations: [res.invitation], outbox: [mail({})] };
}

describe("buildThread", () => {
  it("shows our email, then the creator's reply, then what the system decided, oldest first", () => {
    const run = runWith("Yes, happy to do it", { decision: "accept" });
    const t = buildThread(run, "INV-001");
    expect(t[0]).toMatchObject({ side: "us", label: "invitation" });
    const reply = t.findIndex((e) => e.side === "creator");
    const confirmed = t.findIndex((e) => e.label === "deal confirmed");
    expect(reply).toBeGreaterThan(0);
    expect(t[reply].text).toBe("Yes, happy to do it");
    expect(confirmed).toBeGreaterThan(reply);
    expect(t[confirmed].tone).toBe("ok");
  });

  it("does not repeat an offer as a note when the email is already a bubble", () => {
    const run = runWith("hello", { decision: "unclear" });
    expect(buildThread(run, "INV-001").some((e) => e.label === "offer sent" || e.label === "created")).toBe(false);
  });

  it("puts the escalation email to the manager in the thread and tints it as a warning", () => {
    const run = runWith("Can we do exclusivity?", { decision: "unclear", asks_exclusivity: true });
    run.outbox.push(mail({ id: "em_2", kind: "escalation", to: "manager@example.com", subject: "ESCALATION [INV-001]", body: "Creator asks about exclusivity", created_at: at(NOW, 10).toISOString() }));
    const t = buildThread(run, "INV-001");
    const esc = t.find((e) => e.side === "manager");
    expect(esc).toMatchObject({ label: "escalation", tone: "warn" });
    expect(t.some((e) => e.label === "sent to the manager")).toBe(true);
  });

  it("keeps the run summary out of a single creator's thread", () => {
    const run = runWith("yes", { decision: "accept" });
    run.outbox.push(mail({ id: "em_s", invite_id: null, kind: "summary", to: "manager@example.com" }));
    expect(buildThread(run, "INV-001").some((e) => e.label === "summary")).toBe(false);
  });

  it("marks a reply waiting for the AI and never as a no", () => {
    const run = makeRun(1);
    run.pending_replies.push({ id: "p1", invite_id: "INV-001", body: "sure thing", received_at: at(NOW, 5).toISOString(), attempts: 1, next_attempt_at: at(NOW, 6).toISOString(), last_error: "timeout" });
    const t = buildThread(run, "INV-001");
    expect(t.map((e) => e.label)).toEqual(["creator reply", "waiting for the AI"]);
    expect(t[1].text).toMatch(/never treated as a no/);
  });

  it("returns nothing for an unknown invitation", () => {
    expect(buildThread(makeRun(1), "INV-999")).toEqual([]);
  });
});

describe("lastCreatorReply and nextStep", () => {
  it("returns the newest real reply", () => {
    const run = runWith("Sounds good", { decision: "accept" });
    expect(lastCreatorReply(run.invitations[0])).toBe("Sounds good");
    expect(lastCreatorReply(makeRun(1).invitations[0])).toBeNull();
  });

  it("explains every status in plain words", () => {
    const base = makeRun(1).invitations[0];
    expect(nextStep(base, false)).toMatch(/Waiting for the creator/);
    expect(nextStep(base, true)).toMatch(/waiting for the AI/);
    expect(nextStep({ ...base, reminders_sent: 1 }, false)).toMatch(/reminder was sent/);
    expect(nextStep({ ...base, status: "CONFIRMED" }, false)).toMatch(/confirmation email/);
    expect(nextStep({ ...base, status: "ESCALATED", escalation_reason: "exclusivity" }, false)).toMatch(/exclusivity/);
    expect(nextStep({ ...base, status: "DECLINED" }, false)).toMatch(/said no/);
    expect(nextStep({ ...base, status: "NO_RESPONSE", opted_out: true }, false)).toMatch(/never be emailed again/);
    expect(nextStep({ ...base, status: "NO_RESPONSE" }, false)).toMatch(/Closed/);
    expect(nextStep({ ...base, status: "PENDING_SEND" }, false)).toMatch(/not gone out/);
  });
});

describe("runActivity", () => {
  it("counts emails to creators, replies, counter-offers and manager emails separately", () => {
    const run = runWith("Could you do 12000?", { decision: "propose_fee", fee_amount: 12000 });
    run.outbox = [
      mail({ id: "a", kind: "invitation" }),
      mail({ id: "b", kind: "counter_at_max" }),
      mail({ id: "c", kind: "reminder" }),
      mail({ id: "d", kind: "clarification" }),
      mail({ id: "e", kind: "escalation", to: "manager@example.com" }),
      mail({ id: "f", invite_id: null, kind: "summary", to: "manager@example.com" }),
      mail({ id: "g", kind: "invitation", error: "smtp down" }),
    ];
    run.pending_replies.push({ id: "p", invite_id: "INV-001", body: "ok", received_at: NOW.toISOString(), attempts: 1, next_attempt_at: NOW.toISOString(), last_error: null });
    const a = runActivity(run);
    expect(a).toMatchObject({ emails_to_creators: 4, counter_offers: 1, reminders: 1, clarifications: 1, escalations: 1, waiting_for_ai: 1 });
    expect(a.replies_received).toBe(2); // one stored reply plus one waiting for the AI
  });

  it("counts an open invitation that has been countered as negotiating", () => {
    const run = makeRun(2);
    run.invitations[0] = { ...run.invitations[0], counter_sent: 1 };
    run.invitations[1] = { ...run.invitations[1], counter_sent: 1, status: "CONFIRMED" };
    expect(runActivity(run).negotiating_now).toBe(1);
  });
});
