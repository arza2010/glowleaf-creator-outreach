// Property-style tests: random (including hostile) classifier output and random timing must never break the invariants in docs/06.
import { describe, expect, it } from "vitest";
import { applyReply, checkCompletion, DEFAULT_ENGINE_CONFIG as CFG, failPending, hasDueWork, offerActions, markOfferFailed, queueReply, tickRun, dueReplies, removePending } from "@/core/engine";
import { isTerminal, type Action, type Classification, type Run } from "@/core/types";
import { summaryLine } from "@/core/summary";
import { NOW, at, cls, makeInvitation, makeRun } from "../helpers/builders";

/** Tiny seeded PRNG so failures are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const HOSTILE_FEES: (number | null)[] = [null, null, 0, -1, 1, 9999, 10000, 12000, 14000, 14000.01, 14001, 20000, 99999, 1e9, Number.MAX_SAFE_INTEGER, 1e300, NaN, Infinity, -Infinity, 0.5];

function randomClassification(r: () => number): Classification {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  return cls({
    decision: pick(["accept", "propose_fee", "decline", "unclear"] as const),
    fee_amount: pick(HOSTILE_FEES),
    asks_exclusivity: r() < 0.1,
    asks_ad_reuse: r() < 0.1,
    other_ask: r() < 0.1 ? pick(["free products", "", "   ", "deadline"]) : null,
    opt_out: r() < 0.15,
    is_auto_reply: r() < 0.08,
  });
}

const emails = (actions: Action[]) => actions.filter((a): a is Extract<Action, { type: "email_creator" }> => a.type === "email_creator");

describe("invariants hold for 300 random runs of 60 steps", () => {
  for (let seed = 1; seed <= 300; seed++) {
    it(`seed ${seed}`, () => {
      const r = rng(seed);
      let run: Run = makeRun(5);
      let now = NOW;
      let summaryBatches = 0;
      let summaryRecipients: string[] = [];
      const everOptedOut = new Set<string>();

      for (let step = 0; step < 60; step++) {
        const before = run;
        let actions: Action[] = [];
        if (r() < 0.6) {
          const inv = run.invitations[Math.floor(r() * run.invitations.length)];
          const res = applyReply(run, inv.invite_id, randomClassification(r), now, "text");
          run = res.run;
          actions = res.actions;
        } else {
          now = at(now, Math.floor(r() * 50));
          const res = tickRun(run, now, CFG);
          run = res.run;
          actions = res.actions;
        }
        const done = checkCompletion(run, now);
        run = done.run;
        actions = [...actions, ...done.actions];

        for (const inv of run.invitations) {
          if (inv.opted_out) everOptedOut.add(inv.invite_id);
        }
        // 1. never confirmed above max (and a confirmed fee is a real positive number)
        for (const inv of run.invitations) {
          if (inv.confirmed_fee !== null) {
            expect(inv.confirmed_fee).toBeLessThanOrEqual(inv.creator.max_fee);
            expect(inv.confirmed_fee).toBeGreaterThan(0);
            expect(inv.status).toBe("CONFIRMED");
          }
          // 6. counters
          expect(inv.counter_sent).toBeLessThanOrEqual(1);
          expect(inv.clarifications_sent).toBeLessThanOrEqual(1);
          expect(inv.reminders_sent).toBeLessThanOrEqual(1);
        }
        // 4. terminal never changes status
        for (const old of before.invitations) {
          if (isTerminal(old.status)) {
            expect(run.invitations.find((i) => i.invite_id === old.invite_id)!.status).toBe(old.status);
          }
        }
        // 2. no creator email for anyone who opted out
        for (const a of emails(actions)) {
          const inv = run.invitations.find((i) => i.invite_id === a.invite_id)!;
          expect(inv.opted_out, `emailed opted-out ${a.invite_id}`).toBe(false);
          expect(everOptedOut.has(a.invite_id)).toBe(false);
          expect(isTerminal(inv.status) && !["confirmation", "polite_no_over_max", "thanks_decline", "closing_unclear"].includes(a.kind)).toBe(false);
        }
        // 5. summary only when everything is terminal, at most once
        const summaries = actions.filter((a) => a.type === "email_summary");
        if (summaries.length > 0) {
          summaryBatches++;
          expect(run.invitations.every((i) => isTerminal(i.status))).toBe(true);
          summaryRecipients = summaries.map((s) => (s as Extract<Action, { type: "email_summary" }>).manager_email);
        }
        expect(summaryBatches).toBeLessThanOrEqual(1);
      }
      if (summaryBatches === 1) expect(summaryRecipients).toEqual(["manager@example.com"]);
    });
  }
});

describe("timers (spec 6.1)", () => {
  it("one reminder at 30 min, NO_RESPONSE 30 min after, nothing else", () => {
    let run = makeRun(2);
    let t = at(NOW, 29);
    let res = tickRun(run, t, CFG);
    expect(res.actions).toEqual([]);

    t = at(NOW, 31);
    res = tickRun(run, t, CFG);
    expect(emails(res.actions).map((a) => [a.invite_id, a.kind])).toEqual([["INV-001", "reminder"], ["INV-002", "reminder"]]);
    run = res.run;
    expect(run.invitations.every((i) => i.reminders_sent === 1 && i.status === "AWAITING_REPLY")).toBe(true);

    // ticking again immediately sends nothing more
    expect(tickRun(run, t, CFG).actions).toEqual([]);

    res = tickRun(run, at(t, 29), CFG);
    expect(res.run.invitations.every((i) => i.status === "AWAITING_REPLY")).toBe(true);

    res = tickRun(run, at(t, 31), CFG);
    expect(res.actions).toEqual([]); // no email on NO_RESPONSE
    expect(res.run.invitations.map((i) => i.status)).toEqual(["NO_RESPONSE", "NO_RESPONSE"]);
    expect(res.run.invitations[0].reminders_sent).toBe(1);

    // and it stays that way
    const later = tickRun(res.run, at(t, 5000), CFG);
    expect(later.actions).toEqual([]);
    expect(later.run.invitations.map((i) => i.status)).toEqual(["NO_RESPONSE", "NO_RESPONSE"]);
  });

  it("a clarification restarts the silence clock; the final wait counts from the latest email", () => {
    let run = makeRun(1);
    run = tickRun(run, at(NOW, 31), CFG).run; // reminder sent at +31
    const r = applyReply(run, "INV-001", cls({ decision: "unclear" }), at(NOW, 40), "hmm");
    expect(emails(r.actions)[0].kind).toBe("clarification");
    // reminder_at + 30 = +61 would be too early: clarification went out at +40
    expect(tickRun(r.run, at(NOW, 65), CFG).run.invitations[0].status).toBe("AWAITING_REPLY");
    expect(tickRun(r.run, at(NOW, 71), CFG).run.invitations[0].status).toBe("NO_RESPONSE");
  });

  it("never reminds a creator whose reply is waiting for an AI retry", () => {
    let run = makeRun(1);
    run = queueReply(run, { id: "p1", invite_id: "INV-001", body: "yes", now: NOW, error: "timeout" }, CFG);
    const res = tickRun(run, at(NOW, 120), CFG);
    expect(res.actions).toEqual([]);
    expect(res.run.invitations[0].status).toBe("AWAITING_REPLY");
  });

  it("an opted-out invitation that somehow stays open is closed silently", () => {
    const run = makeRun(1);
    run.invitations[0] = { ...run.invitations[0], opted_out: true };
    const res = tickRun(run, at(NOW, 1), CFG);
    expect(res.actions).toEqual([]);
    expect(res.run.invitations[0].status).toBe("NO_RESPONSE");
  });

  it("opt-out in one invitation silences the same creator's other invitations in the run", () => {
    let run = makeRun(2);
    run.invitations[1] = { ...run.invitations[1], creator: { ...run.invitations[1].creator, email: run.invitations[0].creator.email } };
    run = applyReply(run, "INV-001", cls({ decision: "decline", opt_out: true }), NOW, "stop").run;
    const res = tickRun(run, at(NOW, 1), CFG);
    expect(res.actions).toEqual([]);
    expect(res.run.invitations[1].status).toBe("NO_RESPONSE");
  });

  it("hasDueWork agrees with tickRun", () => {
    const run = makeRun(2);
    expect(hasDueWork(run, at(NOW, 5), CFG)).toBe(false);
    expect(hasDueWork(run, at(NOW, 31), CFG)).toBe(true);
  });
});

describe("completion and summary (spec 6.2)", () => {
  it("fires once, only when every invitation is terminal, one action per manager with sheet order", () => {
    let run = makeRun(3);
    run.invitations[0] = { ...run.invitations[0], manager_email: "a@example.com" };
    run.invitations[1] = { ...run.invitations[1], manager_email: "b@example.com" };
    run.invitations[2] = { ...run.invitations[2], manager_email: "a@example.com" };
    run = applyReply(run, "INV-001", cls({ decision: "accept" }), NOW, "yes").run;
    run = applyReply(run, "INV-002", cls({ decision: "decline" }), NOW, "no").run;
    expect(checkCompletion(run, NOW).actions).toEqual([]);
    run = applyReply(run, "INV-003", cls({ decision: "propose_fee", fee_amount: 12000 }), NOW, "12000").run;
    const done = checkCompletion(run, NOW);
    expect(done.actions).toEqual([
      { type: "email_summary", manager_email: "a@example.com", invite_ids: ["INV-001", "INV-003"] },
      { type: "email_summary", manager_email: "b@example.com", invite_ids: ["INV-002"] },
    ]);
    expect(done.run.summary_sent).toBe(true);
    expect(done.run.complete).toBe(true);
    expect(checkCompletion(done.run, NOW).actions).toEqual([]); // never twice
    expect(run.invitations.map(summaryLine)).toEqual(["INV-001 | CONFIRMED | 10000", "INV-002 | DECLINED | -", "INV-003 | CONFIRMED | 12000"]);
  });
});

describe("classifier failure queue (spec 7.1)", () => {
  it("retries, consumes no counter, then escalates with the verbatim text", () => {
    let run = makeRun(1);
    run = queueReply(run, { id: "p1", invite_id: "INV-001", body: "Yes please, 12000", now: NOW, error: "timeout" }, CFG);
    expect(dueReplies(run, at(NOW, 0.1))).toHaveLength(0);
    expect(dueReplies(run, at(NOW, 1))).toHaveLength(1);

    let res = failPending(run, "p1", "500", at(NOW, 1), CFG);
    expect(res.actions).toEqual([]);
    expect(res.run.pending_replies[0].attempts).toBe(2);
    res = failPending(res.run, "p1", "500", at(NOW, 2), CFG);
    expect(res.run.pending_replies).toHaveLength(0);
    expect(res.run.invitations[0]).toMatchObject({ status: "ESCALATED", escalation_reason: "reply_unreadable", counter_sent: 0, clarifications_sent: 0 });
    expect(res.actions).toEqual([{ type: "email_escalation", invite_id: "INV-001", reasons: ["reply_unreadable"], creator_message: "Yes please, 12000" }]);
  });
  it("removePending drops the item", () => {
    let run = makeRun(1);
    run = queueReply(run, { id: "p1", invite_id: "INV-001", body: "x", now: NOW, error: "e" }, CFG);
    expect(removePending(run, "p1").pending_replies).toEqual([]);
  });
});

describe("first offer delivery", () => {
  it("retries a failed offer, then escalates as delivery_failed", () => {
    let run = makeRun(1, { sent: false });
    expect(offerActions(run, CFG)).toHaveLength(1);
    for (let i = 0; i < 2; i++) {
      const res = markOfferFailed(run, "INV-001", "smtp down", NOW, CFG);
      run = res.run;
      expect(res.actions).toEqual([]);
      expect(run.invitations[0].status).toBe("PENDING_SEND");
    }
    const last = markOfferFailed(run, "INV-001", "smtp down", NOW, CFG);
    expect(last.run.invitations[0]).toMatchObject({ status: "ESCALATED", escalation_reason: "delivery_failed" });
    expect(last.actions[0]).toMatchObject({ type: "email_escalation", reasons: ["delivery_failed"] });
    expect(offerActions(last.run, CFG)).toHaveLength(0);
  });
  it("makeInvitation helper sanity", () => {
    expect(makeInvitation().status).toBe("AWAITING_REPLY");
  });
});
