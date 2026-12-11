// Builds the conversation for ONE invitation: what we emailed, what the creator said, what the system decided.
// Pure: it only reads the run. The dashboard shows it so a manager can follow a deal without opening a mailbox.

import type { EmailKind, Invitation, OutboxEmail, Run } from "./types";

export type ThreadSide = "us" | "creator" | "manager" | "system";

export interface ThreadEntry {
  at: string;
  side: ThreadSide;
  /** Short tag shown on the bubble, e.g. "invitation", "creator reply", "decision". */
  label: string;
  subject?: string;
  text: string;
  /** "ok" | "warn" | "bad" tints the bubble. */
  tone?: "ok" | "warn" | "bad";
  failed?: boolean;
}

// Events that are already visible as an email bubble, so they are not repeated as notes.
const COVERED_BY_EMAIL = new Set(["created", "offer_sent", "counter_sent", "clarification_sent", "reminder_sent", "email_sent"]);

const SYSTEM_LABEL: Record<string, string> = {
  classified: "AI read the reply",
  opt_out: "opt-out",
  auto_reply_ignored: "auto-reply ignored",
  late_reply_ignored: "late reply",
  confirmed: "deal confirmed",
  declined: "declined",
  no_response: "no response",
  escalated: "sent to the manager",
  reply_queued: "AI unavailable",
  offer_failed: "delivery problem",
  email_failed: "delivery problem",
  email_gave_up: "delivery problem",
  email_resent: "email re-sent",
};

const TONE: Record<string, ThreadEntry["tone"]> = {
  confirmed: "ok",
  email_resent: "ok",
  escalated: "warn",
  opt_out: "warn",
  reply_queued: "warn",
  declined: "bad",
  no_response: "bad",
  offer_failed: "bad",
  email_failed: "bad",
  email_gave_up: "bad",
};

function emailEntry(m: OutboxEmail, creatorEmail: string): ThreadEntry {
  const toManager = m.kind === "escalation" || m.kind === "summary" || m.to.toLowerCase() !== creatorEmail.toLowerCase();
  return {
    at: m.created_at,
    side: toManager ? "manager" : "us",
    label: m.kind.replace(/_/g, " "),
    subject: m.subject,
    text: m.body,
    tone: m.kind === "confirmation" ? "ok" : m.kind === "escalation" ? "warn" : undefined,
    failed: m.error !== null,
  };
}

/** Everything that happened to one invitation, oldest first. */
export function buildThread(run: Run, inviteId: string): ThreadEntry[] {
  const inv = run.invitations.find((i) => i.invite_id === inviteId);
  if (!inv) return [];
  const entries: ThreadEntry[] = [];

  for (const m of run.outbox) {
    if (m.invite_id === inviteId && m.kind !== ("summary" as EmailKind)) entries.push(emailEntry(m, inv.creator.email));
  }

  for (const e of inv.events) {
    if (COVERED_BY_EMAIL.has(e.type)) continue;
    if (e.type === "reply") {
      entries.push({ at: e.at, side: "creator", label: "creator reply", text: e.detail ?? "(empty reply)" });
      continue;
    }
    entries.push({ at: e.at, side: "system", label: SYSTEM_LABEL[e.type] ?? e.type.replace(/_/g, " "), text: e.detail ?? "", tone: TONE[e.type] });
  }

  for (const p of run.pending_replies) {
    if (p.invite_id === inviteId) {
      entries.push({ at: p.received_at, side: "creator", label: "creator reply", text: p.body });
      entries.push({ at: p.received_at, side: "system", label: "waiting for the AI", text: "The reply is queued and will be read again shortly. It is never treated as a no.", tone: "warn" });
    }
  }

  // Stable order: by time, and at the same instant a creator reply comes before our decision.
  const rank: Record<ThreadSide, number> = { creator: 0, system: 1, us: 2, manager: 3 };
  return entries.sort((a, b) => a.at.localeCompare(b.at) || rank[a.side] - rank[b.side]);
}

/** The newest thing the creator said, for a one-line preview on the pipeline card. */
export function lastCreatorReply(inv: Invitation): string | null {
  for (let i = inv.events.length - 1; i >= 0; i--) {
    const e = inv.events[i];
    if (e.type === "reply" && e.detail && e.detail !== "(empty reply)") return e.detail;
  }
  return null;
}

/** Plain-English "what happens next" for the manager. */
export function nextStep(inv: Invitation, hasPending: boolean): string {
  if (hasPending) return "A reply has arrived and is waiting for the AI to read it. It will be handled automatically.";
  switch (inv.status) {
    case "PENDING_SEND":
      return "The first offer has not gone out yet. It is retried automatically.";
    case "AWAITING_REPLY":
      return inv.reminders_sent
        ? "A reminder was sent. If there is still no reply, this closes as NO RESPONSE."
        : "Waiting for the creator. If nothing arrives in time, one reminder is sent, then it closes as NO RESPONSE.";
    case "CONFIRMED":
      return "Done. The creator was sent a confirmation email and the deal is in the manager summary.";
    case "ESCALATED":
      return inv.escalation_reason
        ? `Needs the manager: ${inv.escalation_reason}. The manager was emailed the creator's message; the creator was not answered.`
        : "Needs the manager. The manager was emailed; the creator was not answered.";
    case "DECLINED":
      return "The creator said no. They were thanked and will not be contacted again.";
    case "NO_RESPONSE":
      return inv.opted_out ? "The creator opted out. They will never be emailed again." : "No reply after the reminder. Closed; it is listed in the manager summary.";
  }
}

export interface RunActivity {
  emails_to_creators: number;
  replies_received: number;
  counter_offers: number;
  negotiating_now: number;
  clarifications: number;
  reminders: number;
  escalations: number;
  waiting_for_ai: number;
}

const NOT_TO_CREATORS: ReadonlySet<EmailKind> = new Set<EmailKind>(["summary", "escalation", "rejection_notice"]);

/** The numbers a manager asks for first: how much went out, how much came back, how many are negotiating. */
export function runActivity(run: Run): RunActivity {
  const sent = run.outbox.filter((e) => e.error === null);
  return {
    emails_to_creators: sent.filter((e) => !NOT_TO_CREATORS.has(e.kind)).length,
    replies_received: run.invitations.reduce((n, i) => n + i.events.filter((e) => e.type === "reply").length, 0) + run.pending_replies.length,
    counter_offers: sent.filter((e) => e.kind === "counter_at_max").length,
    negotiating_now: run.invitations.filter((i) => i.counter_sent === 1 && (i.status === "AWAITING_REPLY" || i.status === "PENDING_SEND")).length,
    clarifications: sent.filter((e) => e.kind === "clarification").length,
    reminders: sent.filter((e) => e.kind === "reminder").length,
    escalations: sent.filter((e) => e.kind === "escalation").length,
    waiting_for_ai: run.pending_replies.length,
  };
}
