// The draft guard (spec 7.2): validates an AI-written email paragraph before it can be sent.
// On any failure the caller uses the deterministic template instead. Pure.

import { formatMoney } from "./money";
import { kindMentionsFee, templateParagraph, formatDate, type Brand, type EmailFacts } from "./templates";
import type { CreatorEmailKind } from "./types";

export const MIN_DRAFT_CHARS = 20;
export const MAX_DRAFT_CHARS = 900;

/** Words no body may contain, so it can never leak the cap or promise a term. No kind needs any of them. */
export const FORBIDDEN_WORDS = [
  "exclusive",
  "exclusivity",
  "exclusively",
  "usage rights",
  "whitelisting",
  "whitelist",
  "paid ads",
  "ads",
  "advert",
  "contract",
  "guarantee",
  "guaranteed",
  "max",
  "maximum",
  "cap",
  "ceiling",
  "limit",
  "limits",
  "budget",
  "approved",
  "approval",
  "highest",
  "negotiable",
  "negotiate",
];

const FORBIDDEN_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${FORBIDDEN_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|")})(?![\\p{L}\\p{N}])`, "iu");

// Phrases that would commit the brand to something the instructions for that kind do not allow.
const COMMITMENT_RE =
  /\b(?:we (?:will|'ll|shall) pay|will be paid|payment (?:will|within|by|on)|we (?:agree|accept)|we (?:have )?confirm(?:ed)?|is confirmed|are confirmed|booked|locked in|promise|deal is done)\b/i;

const NO_COMMITMENT_KINDS: readonly CreatorEmailKind[] = ["clarification", "polite_no_over_max", "thanks_decline", "closing_unclear", "reminder", "invitation", "counter_at_max"];

export interface GuardResult {
  ok: boolean;
  reasons: string[];
}

/** Every number written in a text, commas removed: "INR 12,000" -> [12000]. */
export function extractNumbers(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ""));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** The numbers an email may contain: the invite ID, the one fee, and numbers already in the campaign, deliverables and date. */
export function allowedNumbers(kind: CreatorEmailKind, f: EmailFacts): Set<number> {
  const allowed = new Set<number>();
  const add = (text: string) => extractNumbers(text).forEach((n) => allowed.add(n));
  add(f.invite_id);
  add(f.campaign);
  add(f.deliverables);
  add(f.post_deadline);
  add(formatDate(f.post_deadline));
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f.post_deadline);
  if (m) [Number(m[1]), Number(m[2]), Number(m[3])].forEach((n) => allowed.add(n));
  if (f.fee !== null && kindMentionsFee(kind)) allowed.add(f.fee);
  return allowed;
}

export function validateDraft(kind: CreatorEmailKind, f: EmailFacts, body: string, brand: Brand): GuardResult {
  const reasons: string[] = [];
  if (typeof body !== "string") return { ok: false, reasons: ["draft is not text"] };
  const text = body.trim();

  // 3. shape
  if (text.length < MIN_DRAFT_CHARS) reasons.push(`too short (${text.length})`);
  if (text.length > MAX_DRAFT_CHARS) reasons.push(`too long (${text.length})`);
  if (/[*#`_~<>|]|\[[^\]]*\]\(|^\s*[-•]\s/m.test(text)) reasons.push("contains markdown or markup");
  if (/https?:|www\.|\w+\.(?:com|in|io|co|net|org)\b|@\w/i.test(text)) reasons.push("contains a link or address");
  if (/^(?:hi|hello|hey|dear|greetings)\b/i.test(text)) reasons.push("contains its own greeting");
  if (/(?:regards|sincerely|cheers|best wishes|warmly)[\s,.!]*(?:team\b.*|\w+)?\s*$/i.test(text)) reasons.push("contains its own sign-off");
  if (/^subject\s*:/i.test(text)) reasons.push("contains a subject line");
  if (/\p{Extended_Pictographic}/u.test(text)) reasons.push("contains emoji");

  // 1. numbers
  const allowed = allowedNumbers(kind, f);
  for (const n of extractNumbers(text)) {
    if (!allowed.has(n)) {
      reasons.push(`number ${n} is not allowed`);
      break;
    }
  }
  if (/[₹$€£]|\brs\.?\s*\d|\brupees?\b|\b\d+(?:\.\d+)?\s*(?:k|lakhs?|lacs?|crores?|thousand|hundred)\b|\b(?:lakhs?|lacs?|crores?|thousand|hundred)\b/i.test(text)) {
    // currency in any form other than the exact fee string is a leak risk
    const stripped = f.fee !== null ? text.split(formatMoney(f.fee, brand.currency)).join("") : text;
    if (/[₹$€£]|\brs\.?\s*\d|\brupees?\b|\b\d+(?:\.\d+)?\s*(?:k|lakhs?|lacs?|crores?|thousand|hundred)\b|\b(?:lakhs?|lacs?|crores?|thousand|hundred)\b/i.test(stripped)) {
      reasons.push("mentions money in a free-form way");
    }
  }
  if (kindMentionsFee(kind) && f.fee !== null) {
    if (!text.includes(formatMoney(f.fee, brand.currency))) reasons.push("does not state the fee exactly");
  }

  // 2. forbidden words
  const hit = FORBIDDEN_RE.exec(text);
  if (hit) reasons.push(`forbidden word "${hit[0].toLowerCase()}"`);

  // 4. no commitments
  if (kind !== "confirmation" && NO_COMMITMENT_KINDS.includes(kind) && COMMITMENT_RE.test(text)) {
    reasons.push("makes a commitment this email must not make");
  }
  if (kind === "confirmation" && /\b(?:will pay|payment|paid|within \d+ days)\b/i.test(text)) {
    reasons.push("promises payment terms");
  }

  return { ok: reasons.length === 0, reasons };
}

/** Pick the paragraph to send: the AI draft if it passes the guard, otherwise the template. */
export function chooseParagraph(
  kind: CreatorEmailKind,
  f: EmailFacts,
  draft: string | null,
  brand: Brand,
): { paragraph: string; source: "llm" | "template"; reasons: string[] } {
  if (draft !== null) {
    const verdict = validateDraft(kind, f, draft, brand);
    if (verdict.ok) return { paragraph: draft.trim(), source: "llm", reasons: [] };
    return { paragraph: templateParagraph(kind, f, brand), source: "template", reasons: verdict.reasons };
  }
  return { paragraph: templateParagraph(kind, f, brand), source: "template", reasons: [] };
}
