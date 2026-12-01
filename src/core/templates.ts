// Deterministic email templates for every kind (spec 7.2 and the "Email kinds at a glance" table). Pure.
// Code always builds the subject, greeting and sign-off. The AI may only write the middle paragraph,
// and if its draft fails the draft guard, the template paragraph below is used instead.

import { formatMoney } from "./money";
import { firstName, oneLine } from "./text";
import type { CreatorEmailKind } from "./types";

export interface Brand {
  brand: string; // "Glowleaf"
  signoff: string; // "Team Glowleaf"
  currency: string; // "INR"
}

export const DEFAULT_BRAND: Brand = { brand: "Glowleaf", signoff: "Team Glowleaf", currency: "INR" };

/** Everything an email is allowed to know. Note there is no max_fee here: only the one fee being referenced. */
export interface EmailFacts {
  invite_id: string;
  creator_name: string | null;
  campaign: string;
  deliverables: string;
  post_deadline: string; // YYYY-MM-DD
  fee: number | null; // the single fee this email mentions, or null
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-15" -> "15 December 2026". Anything unexpected is returned as is. */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

export function subjectFor(kind: CreatorEmailKind, f: EmailFacts): string {
  const c = oneLine(f.campaign, 80);
  const id = `[${oneLine(f.invite_id, 30)}]`;
  switch (kind) {
    case "invitation":
      return `${id} Collaboration invite: ${c}`;
    case "reminder":
      return `${id} Reminder: ${c}`;
    case "clarification":
      return `${id} Quick question about ${c}`;
    case "counter_at_max":
      return `${id} Our best offer for ${c}`;
    case "confirmation":
      return `${id} Confirmed: ${c}`;
    case "polite_no_over_max":
      return `${id} Update on ${c}`;
    case "thanks_decline":
      return `${id} Thanks, ${c}`;
    case "closing_unclear":
      return `${id} Closing the loop: ${c}`;
  }
}

export function greeting(name: string | null): string {
  const first = firstName(name);
  return first ? `Hi ${first},` : "Hi there,";
}

/** The kinds that must mention a fee. */
export const KINDS_WITH_FEE: readonly CreatorEmailKind[] = ["invitation", "reminder", "clarification", "counter_at_max", "confirmation"];

export function kindMentionsFee(kind: CreatorEmailKind): boolean {
  return KINDS_WITH_FEE.includes(kind);
}

/** The deterministic middle paragraph for a kind. */
export function templateParagraph(kind: CreatorEmailKind, f: EmailFacts, brand: Brand): string {
  const fee = f.fee === null ? "" : formatMoney(f.fee, brand.currency);
  const date = formatDate(f.post_deadline);
  const c = oneLine(f.campaign, 80);
  const d = oneLine(f.deliverables, 160);
  switch (kind) {
    case "invitation":
      return `We would love to work with you on our ${c} campaign. The collaboration is ${d}, to be posted by ${date}, and we are offering a fee of ${fee}. If that works for you, please reply with a clear yes. If you would need a different fee, just reply with the single fee you have in mind.`;
    case "reminder":
      return `A gentle reminder about our invitation to collaborate on ${c}: ${d}, to be posted by ${date}, for a fee of ${fee}. Could you let us know with a yes or a no when you get a moment?`;
    case "clarification":
      return `Thanks for getting back to us. We were not quite sure what you meant, so we want to get it right. The offer is ${d} for ${c}, to be posted by ${date}, at a fee of ${fee}. Could you reply with a clear yes, a clear no, or the single fee you would accept?`;
    case "counter_at_max":
      return `Thank you for your reply and for considering ${c}. The most we can offer for ${d} is ${fee}. Would you be able to go ahead at that fee? A clear yes or no would be great.`;
    case "confirmation":
      return `Wonderful, it is a deal. We are confirming ${d} for ${c}, to be posted by ${date}, at a fee of ${fee}. Our team will be in touch shortly with the next steps.`;
    case "polite_no_over_max":
      return `Thank you so much for talking with us about ${c}. We are not able to go further on the fee this time, so we will not be moving ahead on this one. We would love to work together in the future.`;
    case "thanks_decline":
      return `Thank you for letting us know about ${c}. We completely understand and hope we can work together another time.`;
    case "closing_unclear":
      return `We did not receive a clear answer about ${c}, so we will leave it there for now. Thank you for your time, and you are welcome to reach out if anything changes.`;
  }
}

/** Put greeting, paragraph and sign-off together. */
export function assembleEmail(kind: CreatorEmailKind, f: EmailFacts, paragraph: string, brand: Brand): { subject: string; body: string } {
  return {
    subject: subjectFor(kind, f),
    body: `${greeting(f.creator_name)}\n\n${paragraph.trim()}\n\nWarm regards,\n${brand.signoff}`,
  };
}

/** The full deterministic email (no AI involved). */
export function renderTemplate(kind: CreatorEmailKind, f: EmailFacts, brand: Brand): { subject: string; body: string } {
  return assembleEmail(kind, f, templateParagraph(kind, f, brand), brand);
}

/** The facts JSON shown to the drafting model: one fee string, no labels like "max" or "standard". */
export function draftFacts(kind: CreatorEmailKind, f: EmailFacts, brand: Brand): Record<string, string> {
  const facts: Record<string, string> = {
    kind,
    first_name: firstName(f.creator_name) ?? "there",
    campaign: oneLine(f.campaign, 80),
    deliverables: oneLine(f.deliverables, 160),
    post_deadline: formatDate(f.post_deadline),
  };
  if (f.fee !== null && kindMentionsFee(kind)) facts.fee = formatMoney(f.fee, brand.currency);
  return facts;
}
