// Shared types for the whole app. Pure data, no behaviour, no I/O.

// ---------- Roster problems (spec section 3.2) ----------

export type ProblemCode =
  | "EMPTY_FILE"
  | "NOT_AN_EXCEL_FILE"
  | "FILE_TOO_LARGE"
  | "MISSING_SHEET"
  | "MISSING_COLUMN"
  | "EMPTY_INVITATIONS"
  | "TOO_MANY_ROWS"
  | "MISSING_VALUE"
  | "INVALID_EMAIL"
  | "UNKNOWN_CREATOR"
  | "DUPLICATE_CREATOR_ID"
  | "DUPLICATE_INVITE_ID"
  | "INVALID_FEE"
  | "MAX_BELOW_STANDARD"
  | "INVALID_DATE"
  | "CREATOR_NAME_MISSING"
  | "CREATOR_NO_EMAIL_UNINVITED"
  | "PAST_DEADLINE"
  | "MULTIPLE_MANAGERS";

/** One problem found in an uploaded file. Used for both errors and warnings. */
export interface Problem {
  code: ProblemCode;
  sheet: string | null;
  row: number | null; // Excel row number (header = row 1, first data row = 2)
  field: string | null;
  invite_id?: string;
  message: string; // plain English, written for the brand manager
}

// ---------- Roster data ----------

export interface CreatorRow {
  creator_id: string;
  name: string | null;
  email: string | null;
  niche: string | null;
  standard_fee: number;
  max_fee: number;
}

export interface InvitationRow {
  invite_id: string;
  creator_id: string;
  campaign: string;
  deliverables: string;
  post_deadline: string; // always normalised to YYYY-MM-DD
  manager_email: string;
}

/** A validated roster: safe to turn into a run. */
export interface Roster {
  creators: CreatorRow[];
  invitations: InvitationRow[];
}

// ---------- Invitation state (spec section 5) ----------

export type Status =
  | "PENDING_SEND"
  | "AWAITING_REPLY"
  | "CONFIRMED"
  | "DECLINED"
  | "NO_RESPONSE"
  | "ESCALATED";

export const TERMINAL_STATUSES: readonly Status[] = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];

export function isTerminal(status: Status): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export interface InvitationCreator {
  id: string;
  name: string | null;
  email: string;
  standard_fee: number;
  max_fee: number;
}

export interface InvitationEvent {
  at: string; // ISO time
  type: string;
  detail?: string;
}

export interface Invitation {
  invite_id: string;
  creator: InvitationCreator;
  campaign: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
  status: Status;
  offered_fee: number; // the fee currently on offer
  confirmed_fee: number | null;
  counter_sent: 0 | 1;
  clarifications_sent: 0 | 1;
  reminders_sent: 0 | 1;
  opted_out: boolean;
  delivery_attempts: number; // failed attempts to deliver the first offer (live mode)
  last_outbound_at: string | null;
  reminder_at: string | null;
  escalation_reason: string | null;
  events: InvitationEvent[];
}

// ---------- AI classification (spec section 7.1) ----------

export type Decision = "accept" | "propose_fee" | "decline" | "unclear";

export interface Classification {
  decision: Decision;
  fee_amount: number | null;
  asks_exclusivity: boolean;
  asks_ad_reuse: boolean;
  other_ask: string | null;
  opt_out: boolean;
  is_auto_reply: boolean;
  reasoning_short: string;
}

// ---------- Emails ----------

export type CreatorEmailKind =
  | "invitation"
  | "reminder"
  | "clarification"
  | "counter_at_max"
  | "confirmation"
  | "polite_no_over_max"
  | "thanks_decline"
  | "closing_unclear";

export const CREATOR_EMAIL_KINDS: readonly CreatorEmailKind[] = [
  "invitation",
  "reminder",
  "clarification",
  "counter_at_max",
  "confirmation",
  "polite_no_over_max",
  "thanks_decline",
  "closing_unclear",
];

export type EmailKind = CreatorEmailKind | "escalation" | "summary" | "rejection_notice";

/** An email as stored in the outbox (spec section 8). */
export interface OutboxEmail {
  id: string;
  run_id: string | null;
  invite_id: string | null;
  kind: EmailKind;
  to: string;
  subject: string;
  body: string;
  created_at: string;
  delivery: "outbox" | "live";
  provider_id: string | null;
  error: string | null;
}

// ---------- Actions: what the engine asks the services layer to do ----------

export type Action =
  | { type: "email_creator"; invite_id: string; kind: CreatorEmailKind; fee: number | null }
  | { type: "email_escalation"; invite_id: string; reasons: string[]; creator_message: string }
  | { type: "email_summary"; manager_email: string; invite_ids: string[] }
  | { type: "resend_email"; resend_id: string };

// ---------- Run ----------

/** A reply whose classification failed (AI down, bad output). Retried on tick, then escalated. */
export interface PendingReply {
  id: string;
  invite_id: string;
  body: string;
  received_at: string;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
}

/** An email whose delivery failed (not the first offer, which has its own retry). Re-sent on tick, so a summary or an escalation is never lost to one SMTP hiccup. */
export interface ResendItem {
  id: string;
  kind: EmailKind;
  invite_id: string | null;
  to: string;
  subject: string;
  body: string;
  audience: "creator" | "manager";
  attempts: number;
  next_attempt_at: string;
}

export interface RunEvent {
  at: string;
  type: string;
  invite_id?: string;
  detail?: string;
}

export interface Run {
  run_id: string;
  created_at: string;
  invitations: Invitation[]; // sheet order
  outbox: OutboxEmail[];
  events: RunEvent[];
  warnings: Problem[];
  pending_replies: PendingReply[];
  resend_queue: ResendItem[];
  opted_out_emails: string[]; // lower-case creator emails that asked to stop; checked by the EmailPort
  processed_message_ids: string[];
  summary_sent: boolean;
  complete: boolean;
  version: number; // bumped on every save (debugging aid)
}

// ---------- Engine config ----------

export interface EngineConfig {
  reminderAfterMs: number;
  finalWaitAfterReminderMs: number;
  maxClassifyAttempts: number; // total tries (first + retries) before escalating
  classifyRetryDelayMs: number;
  maxDeliveryAttempts: number;
  offerRetryDelayMs: number; // wait between attempts to deliver a first offer that failed
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  reminderAfterMs: 30 * 60_000,
  finalWaitAfterReminderMs: 30 * 60_000,
  maxClassifyAttempts: 3,
  classifyRetryDelayMs: 20_000,
  maxDeliveryAttempts: 3,
  offerRetryDelayMs: 60_000,
};
