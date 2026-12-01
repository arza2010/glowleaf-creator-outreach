import { newInvitation, newRun, markOfferSent } from "@/core/engine";
import type { Classification, CreatorRow, Invitation, InvitationRow, Run } from "@/core/types";

export const NOW = new Date("2026-12-01T09:00:00.000Z");
export const minutes = (n: number) => n * 60_000;
export const at = (base: Date, mins: number) => new Date(base.getTime() + mins * 60_000);

export function makeCreator(over: Partial<CreatorRow> = {}): CreatorRow {
  return { creator_id: "C001", name: "Riya Kapoor", email: "riya@example.com", niche: "Skincare", standard_fee: 10000, max_fee: 14000, ...over };
}

export function makeInvRow(over: Partial<InvitationRow> = {}): InvitationRow {
  return {
    invite_id: "INV-001",
    creator_id: "C001",
    campaign: "Glow Serum Launch",
    deliverables: "1 Reel and 2 Stories",
    post_deadline: "2026-12-15",
    manager_email: "manager@example.com",
    ...over,
  };
}

/** An invitation whose offer has been sent (AWAITING_REPLY), with optional overrides. */
export function makeInvitation(over: Partial<Invitation> = {}, creator: Partial<CreatorRow> = {}): Invitation {
  const inv = newInvitation(makeInvRow(), makeCreator(creator));
  return { ...inv, status: "AWAITING_REPLY", last_outbound_at: NOW.toISOString(), ...over };
}

export function makeRun(n = 3, opts: { sent?: boolean } = {}): Run {
  const creators = Array.from({ length: n }, (_, i) =>
    makeCreator({ creator_id: `C${String(i + 1).padStart(3, "0")}`, email: `c${i + 1}@example.com`, name: `Creator ${i + 1}` }),
  );
  const invitations = creators.map((c, i) => makeInvRow({ invite_id: `INV-${String(i + 1).padStart(3, "0")}`, creator_id: c.creator_id }));
  let run = newRun("run_test", NOW, { creators, invitations }, []);
  if (opts.sent !== false) for (const i of run.invitations) run = markOfferSent(run, i.invite_id, NOW);
  return run;
}

export function cls(over: Partial<Classification> = {}): Classification {
  return {
    decision: "unclear",
    fee_amount: null,
    asks_exclusivity: false,
    asks_ad_reuse: false,
    other_ask: null,
    opt_out: false,
    is_auto_reply: false,
    reasoning_short: "",
    ...over,
  };
}
