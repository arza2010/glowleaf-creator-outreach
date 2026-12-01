// Feed each reply case's EXPECTED classification into decide() and assert the outcome. No AI involved.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decide } from "@/core/engine";
import type { Action, Classification, Decision } from "@/core/types";
import { ROOT } from "../helpers/fixtures";
import { NOW, cls, makeInvitation } from "../helpers/builders";

interface Case {
  id: string;
  context: { offered_fee: number; standard_fee: number; max_fee: number; counter_sent: boolean; clarifications_sent: number };
  reply: string;
  expected: {
    classification: Record<string, unknown>;
    outcome: { status: string; fee: number | null; email: string | null; escalation: boolean; email_any_of?: string[] };
  };
  borderline: boolean;
  note: string;
}
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures/replies/replies.json"), "utf8")) as { cases: Case[] };

/** Null fields in the fixture mean "not checked", so try every decision the classifier could sensibly return. */
function variants(c: Case): Classification[] {
  const e = c.expected.classification;
  const flags = e.asks_exclusivity === true || e.asks_ad_reuse === true || (typeof e.other_ask === "string" && e.other_ask !== "");
  const base = {
    fee_amount: (e.fee_amount as number | null) ?? null,
    asks_exclusivity: e.asks_exclusivity === true,
    asks_ad_reuse: e.asks_ad_reuse === true,
    other_ask: (e.other_ask as string | null) ?? null,
    opt_out: e.opt_out === true,
    is_auto_reply: e.is_auto_reply === true,
  };
  let decisions: Decision[];
  if (typeof e.decision === "string") decisions = [e.decision as Decision];
  else if (flags) decisions = ["accept", "propose_fee", "decline", "unclear"];
  else if (base.fee_amount !== null) decisions = ["propose_fee", "accept"];
  else decisions = ["unclear"];
  return decisions.map((decision) => cls({ ...base, decision }));
}

const creatorEmails = (actions: Action[]) => actions.filter((a) => a.type === "email_creator");

describe("engine matches every case in fixtures/replies/replies.json", () => {
  it("has 46 cases", () => expect(data.cases).toHaveLength(46));

  for (const c of data.cases) {
    it(c.id, () => {
      for (const classification of variants(c)) {
        const inv = makeInvitation(
          {
            offered_fee: c.context.offered_fee,
            counter_sent: c.context.counter_sent ? 1 : 0,
            clarifications_sent: c.context.clarifications_sent > 0 ? 1 : 0,
          },
          { standard_fee: c.context.standard_fee, max_fee: c.context.max_fee },
        );
        const { invitation, actions } = decide(inv, classification, NOW, c.reply);
        const exp = c.expected.outcome;

        const expectedStatus = exp.status === "AWAITING" || exp.status === "IGNORED" ? "AWAITING_REPLY" : exp.status;
        expect(invitation.status, `${c.id} ${classification.decision}`).toBe(expectedStatus);
        expect(invitation.confirmed_fee, c.id).toBe(exp.fee);

        const emails = creatorEmails(actions).map((a) => (a as Extract<Action, { type: "email_creator" }>).kind);
        const allowed = exp.email_any_of ?? (exp.email === null ? [] : [exp.email]);
        if (allowed.length === 0) expect(emails, c.id).toEqual([]);
        else {
          expect(emails, c.id).toHaveLength(1);
          expect(allowed, `${c.id} sent ${emails[0]}`).toContain(emails[0]);
        }
        expect(actions.some((a) => a.type === "email_escalation"), c.id).toBe(exp.escalation);

        // The brief's hard rule, on every case: never confirm above the approved maximum.
        if (invitation.confirmed_fee !== null) expect(invitation.confirmed_fee).toBeLessThanOrEqual(c.context.max_fee);
        // An ignored auto-reply consumes nothing.
        if (exp.status === "IGNORED") {
          expect(invitation.counter_sent).toBe(inv.counter_sent);
          expect(invitation.clarifications_sent).toBe(inv.clarifications_sent);
        }
      }
    });
  }
});

describe("specific rules", () => {
  it("counter is for the max, not the creator's number", () => {
    const inv = makeInvitation();
    const { invitation, actions } = decide(inv, cls({ decision: "propose_fee", fee_amount: 18000 }), NOW, "18000");
    expect(invitation.offered_fee).toBe(14000);
    expect(invitation.counter_sent).toBe(1);
    expect(actions).toEqual([{ type: "email_creator", invite_id: "INV-001", kind: "counter_at_max", fee: 14000 }]);
  });
  it("escalation carries the creator's message verbatim and no creator email", () => {
    const { actions } = decide(makeInvitation(), cls({ asks_exclusivity: true }), NOW, "I need exclusivity!");
    expect(actions).toEqual([{ type: "email_escalation", invite_id: "INV-001", reasons: ["exclusivity"], creator_message: "I need exclusivity!" }]);
  });
  it("late reply to a terminal invitation changes nothing and sends nothing", () => {
    const inv = makeInvitation({ status: "NO_RESPONSE" });
    const { invitation, actions } = decide(inv, cls({ decision: "accept" }), NOW, "yes");
    expect(invitation.status).toBe("NO_RESPONSE");
    expect(actions).toEqual([]);
  });
  it("contradictory classifier output (decline + a fee) asks instead of closing", () => {
    const { invitation, actions } = decide(makeInvitation(), cls({ decision: "decline", fee_amount: 12000 }), NOW, "no, 12000");
    expect(invitation.status).toBe("AWAITING_REPLY");
    expect(actions[0]).toMatchObject({ kind: "clarification" });
  });
  it("zero, negative and absurd fees never confirm", () => {
    for (const fee of [0, -5, Number.MAX_SAFE_INTEGER, 1e300]) {
      const { invitation } = decide(makeInvitation(), cls({ decision: "propose_fee", fee_amount: fee }), NOW, "x");
      expect(invitation.status).not.toBe("CONFIRMED");
    }
  });
});
