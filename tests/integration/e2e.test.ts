// The 12-creator end-to-end scenario from docs/06, driven through the real route handlers.
import { beforeEach, describe, expect, it } from "vitest";
import { escalations, makeHarness, summaryEmails, type Harness } from "../helpers/harness";

let h: Harness;
beforeEach(() => {
  h = makeHarness();
});

describe("upload of the official sample", () => {
  it("starts a run and emails the creator the offer at the standard fee", async () => {
    const r = await h.upload("valid/01_official_sample.xlsx");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: "started", invitations: 1, emails_sent: 1, warnings: [] });
    expect(r.json.run_id).toMatch(/^run_/);
    expect(r.json.run_url).toBe(`/runs/${r.json.run_id}`);
    expect(r.json.invites).toEqual([{ invite_id: "INV-001", status: "AWAITING_REPLY" }]);
    const run = await h.run(r.json.run_id);
    expect(run.outbox).toHaveLength(1);
    expect(run.outbox[0]).toMatchObject({ kind: "invitation", to: "riya.kapoor@example.com", subject: "[INV-001] Collaboration invite: Glow Serum Launch", delivery: "outbox" });
    expect(run.outbox[0].body).toContain("INR 10,000");
    expect(run.outbox[0].body).toContain("Hi Riya,");
  });
});

describe("12 creators, every outcome, one summary", () => {
  it("reaches the right statuses, fees, subjects and a single exact summary", async () => {
    const up = await h.upload("valid/02_campaign_12_creators.xlsx");
    expect(up.status).toBe(200);
    expect(up.json.emails_sent).toBe(12);
    const runId = up.json.run_id as string;
    const send = (invite_id: string, body: string) => h.reply({ run_id: runId, invite_id, body });

    let r = await send("INV-001", "Yes!");
    expect(r.json).toMatchObject({ status: "CONFIRMED", confirmed_fee: 10000, run_complete: false, summary_sent: false });
    expect(r.json.emails[0]).toMatchObject({ kind: "confirmation", subject: "[INV-001] Confirmed: Glow Serum Launch" });

    r = await send("INV-002", "Can you do 10000?");
    expect(r.json).toMatchObject({ status: "CONFIRMED", confirmed_fee: 10000 });

    r = await send("INV-003", "I need 20000");
    expect(r.json).toMatchObject({ status: "AWAITING_REPLY", offered_fee: 16000, counter_sent: 1 });
    expect(r.json.emails[0]).toMatchObject({ kind: "counter_at_max", subject: "[INV-003] Our best offer for Glow Serum Launch" });
    r = await send("INV-003", "Still not enough, 20000 or nothing");
    expect(r.json).toMatchObject({ status: "DECLINED", confirmed_fee: null });
    expect(r.json.emails[0].kind).toBe("polite_no_over_max");

    r = await send("INV-004", "I want 15000");
    expect(r.json).toMatchObject({ status: "AWAITING_REPLY", offered_fee: 12000 });
    r = await send("INV-004", "ok");
    expect(r.json).toMatchObject({ status: "CONFIRMED", confirmed_fee: 12000 }); // the max, never more

    r = await send("INV-005", "I need exclusivity");
    expect(r.json).toMatchObject({ status: "ESCALATED" });
    expect(r.json.emails).toHaveLength(1);
    expect(r.json.emails[0]).toMatchObject({ kind: "escalation", to: "manager@example.com", subject: "ESCALATION [INV-005]" });

    r = await send("INV-006", "maybe");
    expect(r.json).toMatchObject({ status: "AWAITING_REPLY", clarifications_sent: 1 });
    expect(r.json.emails[0].kind).toBe("clarification");
    r = await send("INV-006", "dunno");
    expect(r.json).toMatchObject({ status: "DECLINED" });

    r = await send("INV-007", "stop emailing me");
    expect(r.json).toMatchObject({ status: "DECLINED", opted_out: true, emails: [] });

    r = await send("INV-008", "no thanks");
    expect(r.json).toMatchObject({ status: "DECLINED" });
    expect(r.json.emails[0].kind).toBe("thanks_decline");

    // INV-009..012 stay silent. Nothing happens before the reminder time.
    let run = await h.run(runId);
    expect(summaryEmails(run)).toHaveLength(0);
    await h.advanceMinutes(20);
    expect((await h.run(runId)).invitations.filter((i) => i.reminders_sent === 1)).toHaveLength(0);

    // +35 min: exactly one reminder each for the four silent creators
    await h.advanceMinutes(20);
    run = await h.run(runId);
    const silent = run.invitations.filter((i) => ["INV-009", "INV-010", "INV-011", "INV-012"].includes(i.invite_id));
    expect(silent.every((i) => i.status === "AWAITING_REPLY" && i.reminders_sent === 1)).toBe(true);
    expect(run.outbox.filter((e) => e.kind === "reminder").map((e) => e.invite_id).sort()).toEqual(["INV-009", "INV-010", "INV-011", "INV-012"]);
    expect(run.outbox.find((e) => e.kind === "reminder")!.subject).toMatch(/^\[INV-0\d\d\] Reminder: Glow Serum Launch$/);
    expect(summaryEmails(run)).toHaveLength(0);

    // +65 min more: NO_RESPONSE, and the summary arrives once
    await h.advanceMinutes(65);
    run = await h.run(runId);
    expect(run.invitations.filter((i) => i.status === "NO_RESPONSE").map((i) => i.invite_id)).toEqual(["INV-009", "INV-010", "INV-011", "INV-012"]);
    expect(run.outbox.filter((e) => e.kind === "reminder")).toHaveLength(4); // never a second reminder
    expect(run.complete).toBe(true);
    expect(run.summary_sent).toBe(true);

    const summaries = summaryEmails(run);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].subject).toBe("Creator outreach summary");
    expect(summaries[0].to).toBe("manager@example.com");
    expect(summaries[0].body).toBe(
      [
        "INV-001 | CONFIRMED | 10000",
        "INV-002 | CONFIRMED | 10000",
        "INV-003 | DECLINED | -",
        "INV-004 | CONFIRMED | 12000",
        "INV-005 | ESCALATED | -",
        "INV-006 | DECLINED | -",
        "INV-007 | DECLINED | -",
        "INV-008 | DECLINED | -",
        "INV-009 | NO_RESPONSE | -",
        "INV-010 | NO_RESPONSE | -",
        "INV-011 | NO_RESPONSE | -",
        "INV-012 | NO_RESPONSE | -",
      ].join("\n"),
    );
    expect(escalations(run).map((e) => e.subject)).toEqual(["ESCALATION [INV-005]"]);

    // Keep ticking: nothing more is ever sent
    const countBefore = run.outbox.length;
    await h.advanceMinutes(600);
    await h.tick();
    run = await h.run(runId);
    expect(run.outbox).toHaveLength(countBefore);
    expect(summaryEmails(run)).toHaveLength(1);

    // Invariants over everything that was sent
    for (const e of h.creatorMail(run)) expect(e.subject).toMatch(/^\[INV-0\d\d\] /);
    const optedOutMail = run.outbox.filter((e) => e.invite_id === "INV-007" && e.kind !== "escalation" && e.kind !== "summary");
    expect(optedOutMail.map((e) => e.kind)).toEqual(["invitation"]); // only the original offer
    expect(run.invitations.every((i) => i.confirmed_fee === null || i.confirmed_fee <= i.creator.max_fee)).toBe(true);

    // The late reply is ignored: no email, summary unchanged
    const late = await h.reply({ run_id: runId, invite_id: "INV-009", body: "Sorry, yes! 13000 is fine" });
    expect(late.json).toMatchObject({ status: "NO_RESPONSE", ignored: true, emails: [] });
    expect((await h.run(runId)).outbox).toHaveLength(countBefore);
  });
});

describe("timers with env overrides", () => {
  it("REMINDER_AFTER_MIN and FINAL_WAIT_AFTER_REMINDER_MIN shrink the waits", async () => {
    h = makeHarness({ env: { REMINDER_AFTER_MIN: "1", FINAL_WAIT_AFTER_REMINDER_MIN: "2" } });
    const up = await h.upload("valid/01_official_sample.xlsx");
    await h.advanceMinutes(1.5);
    expect((await h.run(up.json.run_id)).invitations[0].reminders_sent).toBe(1);
    await h.advanceMinutes(2.5);
    const run = await h.run(up.json.run_id);
    expect(run.invitations[0].status).toBe("NO_RESPONSE");
    expect(summaryEmails(run)).toHaveLength(1);
    expect(summaryEmails(run)[0].body).toBe("INV-001 | NO_RESPONSE | -");
  });
});

describe("lazy tick", () => {
  it("timers advance just by looking at the run, with no explicit tick call", async () => {
    const up = await h.upload("valid/01_official_sample.xlsx");
    await h.clock.advance(31 * 60);
    const run = await h.run(up.json.run_id); // GET triggers the lazy tick
    expect(run.invitations[0].reminders_sent).toBe(1);
  });
});
