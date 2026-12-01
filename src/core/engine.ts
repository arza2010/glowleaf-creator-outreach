// The decision engine (spec section 6). Pure: no I/O, no env, no clock, no randomness.
// The AI only classifies a reply. Everything that matters (fee limits, counters, statuses,
// who gets emailed) is decided here. Blast radius of any hostile reply: confirm at a fee that
// is at or below max_fee, or escalate. Nothing else.

import { formatMoney } from "./money";
import { normEmail, truncate } from "./text";
import {
  DEFAULT_ENGINE_CONFIG,
  isTerminal,
  type Action,
  type Classification,
  type CreatorRow,
  type EngineConfig,
  type Invitation,
  type InvitationRow,
  type PendingReply,
  type Roster,
  type Run,
  type Status,
} from "./types";

export { DEFAULT_ENGINE_CONFIG };

const MAX_INVITATION_EVENTS = 60;
const MAX_RUN_EVENTS = 300;
const MAX_MESSAGE_IDS = 300;

// ---------- constructors ----------

export function newInvitation(row: InvitationRow, creator: CreatorRow): Invitation {
  return {
    invite_id: row.invite_id,
    creator: {
      id: creator.creator_id,
      name: creator.name,
      email: creator.email ?? "",
      standard_fee: creator.standard_fee,
      max_fee: creator.max_fee,
    },
    campaign: row.campaign,
    deliverables: row.deliverables,
    post_deadline: row.post_deadline,
    manager_email: row.manager_email,
    status: "PENDING_SEND",
    offered_fee: creator.standard_fee, // [B1] every creator is offered the standard fee
    confirmed_fee: null,
    counter_sent: 0,
    clarifications_sent: 0,
    reminders_sent: 0,
    opted_out: false,
    delivery_attempts: 0,
    last_outbound_at: null,
    reminder_at: null,
    escalation_reason: null,
    events: [],
  };
}

/** Build a new run from a validated roster. Invitations keep the sheet order. */
export function newRun(runId: string, now: Date, roster: Roster, warnings: Run["warnings"]): Run {
  const creators = new Map(roster.creators.map((c) => [c.creator_id.toLowerCase(), c]));
  const invitations = roster.invitations.map((row) => {
    const creator = creators.get(row.creator_id.toLowerCase());
    if (!creator) throw new Error(`Invitation ${row.invite_id} has no creator (roster was not validated)`);
    const inv = newInvitation(row, creator);
    return addEvent(inv, now, "created", `Offer at standard fee ${inv.offered_fee}`);
  });
  return {
    run_id: runId,
    created_at: now.toISOString(),
    invitations,
    outbox: [],
    events: [{ at: now.toISOString(), type: "upload", detail: `${invitations.length} invitations` }],
    warnings,
    pending_replies: [],
    resend_queue: [],
    opted_out_emails: [],
    processed_message_ids: [],
    summary_sent: false,
    complete: false,
    version: 0,
  };
}

// ---------- small helpers ----------

function clone<T>(x: T): T {
  return structuredClone(x);
}

export function addEvent(inv: Invitation, now: Date, type: string, detail?: string): Invitation {
  const events = [...inv.events, { at: now.toISOString(), type, ...(detail ? { detail: truncate(detail, 300) } : {}) }];
  return { ...inv, events: events.slice(-MAX_INVITATION_EVENTS) };
}

export function addRunEvent(run: Run, now: Date, type: string, invite_id?: string, detail?: string): Run {
  const events = [...run.events, { at: now.toISOString(), type, ...(invite_id ? { invite_id } : {}), ...(detail ? { detail: truncate(detail, 300) } : {}) }];
  return { ...run, events: events.slice(-MAX_RUN_EVENTS) };
}

export function findInvitation(run: Run, inviteId: string): Invitation | undefined {
  const key = inviteId.trim().toUpperCase();
  return run.invitations.find((i) => i.invite_id.toUpperCase() === key);
}

function replaceInvitation(run: Run, inv: Invitation): Run {
  return { ...run, invitations: run.invitations.map((i) => (i.invite_id === inv.invite_id ? inv : i)) };
}

export function isRunComplete(run: Run): boolean {
  return run.invitations.length > 0 && run.invitations.every((i) => isTerminal(i.status));
}

// ---------- on_reply ----------

export interface DecideResult {
  invitation: Invitation;
  actions: Action[];
}

type Interpretation =
  | { kind: "accept" | "propose"; requested: number }
  | { kind: "decline" }
  | { kind: "unclear" };

/** Turn the classifier's fields into one of four meanings, repairing contradictory output safely. */
function interpret(cls: Classification, offeredFee: number): Interpretation {
  const fee = cls.fee_amount;
  // A fee below 1, negative, or not a number is nonsense. Anything else is rounded to a whole currency unit,
  // because a deal is a specific whole-number fee (and the summary prints plain integers).
  const feeIsUsable = fee !== null && Number.isFinite(fee) && fee >= 1;
  if (fee !== null && !feeIsUsable) return { kind: "unclear" };
  switch (cls.decision) {
    case "accept":
      // A plain "yes" means yes to the fee currently on offer [B5].
      return { kind: "accept", requested: feeIsUsable ? Math.round(fee) : offeredFee };
    case "propose_fee":
      return feeIsUsable ? { kind: "propose", requested: Math.round(fee) } : { kind: "unclear" };
    case "decline":
      // "decline" that also names a fee contradicts itself: ask rather than close the thread.
      return feeIsUsable ? { kind: "unclear" } : { kind: "decline" };
    default:
      return { kind: "unclear" };
  }
}

function escalationReasons(cls: Classification): string[] {
  const reasons: string[] = [];
  if (cls.asks_exclusivity) reasons.push("exclusivity");
  if (cls.asks_ad_reuse) reasons.push("ad reuse");
  if (cls.other_ask !== null && cls.other_ask.trim() !== "") reasons.push(`other: ${truncate(cls.other_ask.trim(), 120)}`);
  return reasons;
}

/** Apply one classified reply to one invitation. Spec 6, `on_reply`. */
export function decide(invitation: Invitation, cls: Classification, now: Date, replyText = ""): DecideResult {
  let inv = clone(invitation);
  const actions: Action[] = [];
  inv = addEvent(inv, now, "reply", replyText === "" ? "(empty reply)" : replyText);

  // Terminal invitations never change again; late replies are ignored [B8].
  if (isTerminal(inv.status)) {
    if (cls.opt_out) inv.opted_out = true;
    inv = addEvent(inv, now, "late_reply_ignored", `already ${inv.status}`);
    return { invitation: inv, actions };
  }

  // Out-of-office and similar are not real replies.
  if (cls.is_auto_reply) {
    inv = addEvent(inv, now, "auto_reply_ignored");
    return { invitation: inv, actions };
  }

  if (cls.opt_out) {
    inv.opted_out = true; // [B9]
    inv = addEvent(inv, now, "opt_out", "Creator asked not to be emailed again");
  }

  const note = (text: string) => {
    inv = addEvent(inv, now, "classified", text);
  };
  const setStatus = (s: Status, type: string, detail?: string) => {
    inv.status = s;
    inv = addEvent(inv, now, type, detail);
  };
  const email = (kind: Extract<Action, { type: "email_creator" }>["kind"], fee: number | null) => {
    if (inv.opted_out) return; // [B9] never email an opted-out creator
    actions.push({ type: "email_creator", invite_id: inv.invite_id, kind, fee });
  };

  // 1. Anything the brief does not cover wins over everything else [B6].
  const reasons = escalationReasons(cls);
  if (reasons.length > 0) {
    note(`asks outside the brief: ${reasons.join("; ")}`);
    inv.escalation_reason = reasons.join("; ");
    setStatus("ESCALATED", "escalated", inv.escalation_reason);
    actions.push({ type: "email_escalation", invite_id: inv.invite_id, reasons, creator_message: replyText }); // manager only [A5]
    return { invitation: inv, actions };
  }

  const meaning = interpret(cls, inv.offered_fee);
  note(`${cls.decision}${cls.fee_amount !== null ? ` fee=${cls.fee_amount}` : ""} -> ${meaning.kind}`);

  if (meaning.kind === "accept" || meaning.kind === "propose") {
    const requested = meaning.requested;
    if (requested <= inv.creator.max_fee) {
      // [B2] a specific fee at or below the approved maximum can be agreed [A6]
      inv.confirmed_fee = requested;
      setStatus("CONFIRMED", "confirmed", `at ${requested}`);
      email("confirmation", requested);
    } else if (inv.counter_sent === 0 && !inv.opted_out) {
      // [B3] come back once with the maximum, never beyond it
      inv.counter_sent = 1;
      inv.offered_fee = inv.creator.max_fee;
      inv.last_outbound_at = now.toISOString();
      inv = addEvent(inv, now, "counter_sent", `Counter at ${inv.offered_fee}`);
      email("counter_at_max", inv.offered_fee);
    } else {
      // [B4] still above the maximum: a polite no
      setStatus("DECLINED", "declined", "asked for more than the approved fee after the counter");
      email("polite_no_over_max", null);
    }
    return { invitation: inv, actions };
  }

  if (meaning.kind === "decline") {
    setStatus("DECLINED", "declined", "creator declined");
    email("thanks_decline", null);
    return { invitation: inv, actions };
  }

  // unclear [B7]
  if (inv.clarifications_sent === 0 && !inv.opted_out) {
    inv.clarifications_sent = 1;
    inv.last_outbound_at = now.toISOString();
    inv = addEvent(inv, now, "clarification_sent");
    email("clarification", inv.offered_fee);
  } else {
    setStatus("DECLINED", "declined", "still unclear after one clarification: treated as a no");
    email("closing_unclear", null);
  }
  return { invitation: inv, actions };
}

/** Apply a classified reply to the right invitation inside a run. Updates run-level opt-out bookkeeping. */
export function applyReply(run: Run, inviteId: string, cls: Classification, now: Date, replyText: string): { run: Run; actions: Action[] } {
  const inv = findInvitation(run, inviteId);
  if (!inv) return { run, actions: [] };
  const res = decide(inv, cls, now, replyText);
  let next = replaceInvitation(run, res.invitation);
  if (res.invitation.opted_out) next = withOptOut(next, res.invitation.creator.email);
  return { run: next, actions: res.actions };
}

function withOptOut(run: Run, email: string): Run {
  const key = normEmail(email);
  return run.opted_out_emails.includes(key) ? run : { ...run, opted_out_emails: [...run.opted_out_emails, key] };
}

// ---------- classifier failures (spec 7.1) ----------

export function queueReply(run: Run, p: { id: string; invite_id: string; body: string; now: Date; error: string }, cfg: EngineConfig): Run {
  const pending: PendingReply = {
    id: p.id,
    invite_id: p.invite_id,
    body: p.body,
    received_at: p.now.toISOString(),
    attempts: 1,
    next_attempt_at: new Date(p.now.getTime() + cfg.classifyRetryDelayMs).toISOString(),
    last_error: truncate(p.error, 200),
  };
  const inv = findInvitation(run, p.invite_id);
  let next: Run = { ...run, pending_replies: [...run.pending_replies, pending] };
  if (inv) next = replaceInvitation(next, addEvent(inv, p.now, "reply_queued", `AI could not read the reply: ${truncate(p.error, 120)}`));
  return next;
}

export function dueReplies(run: Run, now: Date): PendingReply[] {
  return run.pending_replies.filter((p) => new Date(p.next_attempt_at).getTime() <= now.getTime());
}

export function removePending(run: Run, id: string): Run {
  return { ...run, pending_replies: run.pending_replies.filter((p) => p.id !== id) };
}

/** A retry failed again. After the last attempt, escalate with the creator's text so a human sees it [A11]. */
export function failPending(run: Run, id: string, error: string, now: Date, cfg: EngineConfig): { run: Run; actions: Action[] } {
  const p = run.pending_replies.find((x) => x.id === id);
  if (!p) return { run, actions: [] };
  const attempts = p.attempts + 1;
  if (attempts < cfg.maxClassifyAttempts) {
    const updated: PendingReply = {
      ...p,
      attempts,
      last_error: truncate(error, 200),
      next_attempt_at: new Date(now.getTime() + cfg.classifyRetryDelayMs).toISOString(),
    };
    return { run: { ...run, pending_replies: run.pending_replies.map((x) => (x.id === id ? updated : x)) }, actions: [] };
  }
  let next = removePending(run, id);
  const inv = findInvitation(next, p.invite_id);
  if (!inv || isTerminal(inv.status)) return { run: next, actions: [] };
  let esc = clone(inv);
  esc.status = "ESCALATED";
  esc.escalation_reason = "reply_unreadable";
  esc = addEvent(esc, now, "escalated", `reply_unreadable after ${attempts} attempts: ${truncate(error, 120)}`);
  next = replaceInvitation(next, esc);
  return {
    run: next,
    actions: [{ type: "email_escalation", invite_id: esc.invite_id, reasons: ["reply_unreadable"], creator_message: p.body }],
  };
}

// ---------- first offer delivery ----------

/** Has a failed first offer waited long enough for another attempt? */
function offerRetryReady(i: Invitation, now: Date, cfg: EngineConfig): boolean {
  if (i.delivery_attempts === 0) return true;
  const last = [...i.events].reverse().find((e) => e.type === "offer_failed");
  return !last || Date.parse(last.at) + cfg.offerRetryDelayMs <= now.getTime();
}

/** Offer emails still to be sent (new run, or an earlier delivery failed). Pass `now` to space out retries. */
export function offerActions(run: Run, cfg: EngineConfig, now?: Date): Action[] {
  return run.invitations
    .filter(
      (i) =>
        i.status === "PENDING_SEND" &&
        i.delivery_attempts < cfg.maxDeliveryAttempts &&
        !run.opted_out_emails.includes(normEmail(i.creator.email)) &&
        (now === undefined || offerRetryReady(i, now, cfg)),
    )
    .map((i) => ({ type: "email_creator", invite_id: i.invite_id, kind: "invitation", fee: i.offered_fee }) as Action);
}

export function markOfferSent(run: Run, inviteId: string, now: Date): Run {
  const inv = findInvitation(run, inviteId);
  if (!inv || inv.status !== "PENDING_SEND") return run;
  let next = clone(inv);
  next.status = "AWAITING_REPLY";
  next.last_outbound_at = now.toISOString();
  next = addEvent(next, now, "offer_sent", `Offer at ${next.offered_fee}`);
  return replaceInvitation(run, next);
}

/** The offer could not be delivered. After the last attempt, escalate with reason delivery_failed. */
export function markOfferFailed(run: Run, inviteId: string, error: string, now: Date, cfg: EngineConfig): { run: Run; actions: Action[] } {
  const inv = findInvitation(run, inviteId);
  if (!inv || inv.status !== "PENDING_SEND") return { run, actions: [] };
  let next = clone(inv);
  next.delivery_attempts += 1;
  next = addEvent(next, now, "offer_failed", `Attempt ${next.delivery_attempts}: ${truncate(error, 160)}`);
  const actions: Action[] = [];
  if (next.delivery_attempts >= cfg.maxDeliveryAttempts) {
    next.status = "ESCALATED";
    next.escalation_reason = "delivery_failed";
    next = addEvent(next, now, "escalated", "delivery_failed");
    actions.push({ type: "email_escalation", invite_id: next.invite_id, reasons: ["delivery_failed"], creator_message: `(The offer email to ${next.creator.email} could not be delivered: ${truncate(error, 160)})` });
  }
  return { run: replaceInvitation(run, next), actions };
}

// ---------- failed emails (not the first offer) ----------

export function resendActions(run: Run, now: Date): Action[] {
  return (run.resend_queue ?? [])
    .filter((r) => Date.parse(r.next_attempt_at) <= now.getTime())
    .map((r) => ({ type: "resend_email", resend_id: r.id }) as Action);
}

// ---------- timers (spec 6.1) ----------

/** True if tick() would change anything. Lets the service skip locking runs with nothing to do. */
export function hasDueWork(run: Run, now: Date, cfg: EngineConfig): boolean {
  if (run.complete && run.pending_replies.length === 0 && (run.resend_queue ?? []).length === 0) return false;
  if (dueReplies(run, now).length > 0) return true;
  if (resendActions(run, now).length > 0) return true;
  if (offerActions(run, cfg, now).length > 0) return true;
  const t = now.getTime();
  const pendingFor = new Set(run.pending_replies.map((p) => p.invite_id));
  for (const i of run.invitations) {
    if (isTerminal(i.status)) continue;
    if (i.opted_out || run.opted_out_emails.includes(normEmail(i.creator.email))) return true;
    if (i.status !== "AWAITING_REPLY" || pendingFor.has(i.invite_id)) continue;
    if (i.reminders_sent === 0 && i.last_outbound_at && t >= Date.parse(i.last_outbound_at) + cfg.reminderAfterMs) return true;
    if (i.reminders_sent === 1 && t >= noResponseAt(i, cfg)) return true;
  }
  return !run.complete && isRunComplete(run);
}

/** When a reminded creator becomes NO_RESPONSE: a full final wait after the latest email we sent them. */
function noResponseAt(i: Invitation, cfg: EngineConfig): number {
  const last = Math.max(i.reminder_at ? Date.parse(i.reminder_at) : 0, i.last_outbound_at ? Date.parse(i.last_outbound_at) : 0);
  return last + cfg.finalWaitAfterReminderMs;
}

/** Run due timers: one reminder, then NO_RESPONSE. Never contacts opted-out creators. */
export function tickRun(run: Run, now: Date, cfg: EngineConfig): { run: Run; actions: Action[] } {
  let next = run;
  const actions: Action[] = [];
  const t = now.getTime();
  const pendingFor = new Set(run.pending_replies.map((p) => p.invite_id)); // creator replied; AI retry in progress

  for (const original of run.invitations) {
    if (isTerminal(original.status)) continue;
    let inv = clone(original);

    const suppressed = inv.opted_out || next.opted_out_emails.includes(normEmail(inv.creator.email));
    if (suppressed) {
      inv.opted_out = true;
      inv.status = "NO_RESPONSE";
      inv = addEvent(inv, now, "no_response", "creator opted out: closed without emailing");
      next = replaceInvitation(next, inv);
      continue;
    }
    if (inv.status !== "AWAITING_REPLY" || pendingFor.has(inv.invite_id)) continue;

    if (inv.reminders_sent === 0 && inv.last_outbound_at && t >= Date.parse(inv.last_outbound_at) + cfg.reminderAfterMs) {
      inv.reminders_sent = 1; // [B8] exactly one reminder, ever
      inv.reminder_at = now.toISOString();
      inv = addEvent(inv, now, "reminder_sent");
      actions.push({ type: "email_creator", invite_id: inv.invite_id, kind: "reminder", fee: inv.offered_fee });
      next = replaceInvitation(next, inv);
    } else if (inv.reminders_sent === 1 && t >= noResponseAt(inv, cfg)) {
      inv.status = "NO_RESPONSE";
      inv = addEvent(inv, now, "no_response", "no reply after the reminder");
      next = replaceInvitation(next, inv);
    }
  }
  return { run: next, actions };
}

// ---------- completion and summary (spec 6.2) ----------

/**
 * When every invitation is terminal and the summary has not gone out, mark it sent and return the
 * summary actions: one per distinct manager, holding only their invitations [A9]. Never twice.
 */
export function checkCompletion(run: Run, now: Date): { run: Run; actions: Action[] } {
  const complete = isRunComplete(run);
  if (!complete) return { run: run.complete ? { ...run, complete: false } : run, actions: [] };
  if (run.summary_sent) return { run: run.complete ? run : { ...run, complete: true }, actions: [] };

  const byManager = new Map<string, { email: string; ids: string[] }>();
  for (const inv of run.invitations) {
    const key = normEmail(inv.manager_email);
    const entry = byManager.get(key) ?? { email: inv.manager_email, ids: [] };
    entry.ids.push(inv.invite_id);
    byManager.set(key, entry);
  }
  const actions: Action[] = [...byManager.values()].map((m) => ({ type: "email_summary", manager_email: m.email, invite_ids: m.ids }));
  let next: Run = { ...run, complete: true, summary_sent: true };
  next = addRunEvent(next, now, "summary_sent", undefined, `${actions.length} manager(s)`);
  return { run: next, actions };
}

// ---------- tiny view helper used by templates and the UI ----------

export function feeLabel(fee: number, currency: string): string {
  return formatMoney(fee, currency);
}

export function capMessageIds(ids: string[]): string[] {
  return ids.slice(-MAX_MESSAGE_IDS);
}
