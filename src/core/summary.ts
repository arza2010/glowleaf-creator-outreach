// Manager-facing emails: the summary, the escalation, the rejection notice (spec 6.2, 6.3, 9). Pure.
// The subjects are exact strings from the brief and are asserted in tests.

import { formatMoney, formatPlain } from "./money";
import { oneLine, truncate } from "./text";
import type { Brand } from "./templates";
import type { Invitation, Problem } from "./types";

export const SUMMARY_SUBJECT = "Creator outreach summary";
export const REJECTION_SUBJECT = "Roster upload rejected";

export const escalationSubject = (inviteId: string) => `ESCALATION [${oneLine(inviteId, 40)}]`;

/** `INV-001 | CONFIRMED | 12000` / `INV-002 | DECLINED | -` */
export function summaryLine(inv: Pick<Invitation, "invite_id" | "status" | "confirmed_fee">): string {
  const fee = inv.status === "CONFIRMED" && inv.confirmed_fee !== null ? formatPlain(inv.confirmed_fee) : "-";
  return `${inv.invite_id} | ${inv.status} | ${fee}`;
}

/** The summary body is ONLY the lines, in sheet order. No greeting, no signature. */
export function formatSummary(invitations: Pick<Invitation, "invite_id" | "status" | "confirmed_fee">[]): string {
  return invitations.map(summaryLine).join("\n");
}

const MAX_VERBATIM = 8000;

export function formatEscalation(inv: Invitation, reasons: string[], creatorMessage: string, brand: Brand): { subject: string; body: string } {
  const verbatim = creatorMessage.length > MAX_VERBATIM ? `${creatorMessage.slice(0, MAX_VERBATIM)}\n[message cut after ${MAX_VERBATIM} characters]` : creatorMessage;
  const lines = [
    `Invite: ${inv.invite_id}`,
    `Creator: ${inv.creator.name ?? "(no name on file)"} <${inv.creator.email}>`,
    `Campaign: ${inv.campaign}`,
    `Fee on offer: ${formatMoney(inv.offered_fee, brand.currency)}`,
    `Needs your decision: ${reasons.length > 0 ? reasons.join("; ") : "(not specified)"}`,
    "",
    "The creator's message, verbatim:",
    "-----",
    verbatim.trim() === "" ? "(empty)" : verbatim,
    "-----",
    "",
    `${inv.invite_id} is now marked ESCALATED. The system has not replied to the creator and will not email them about this invitation. Please take it from here.`,
  ];
  return { subject: escalationSubject(inv.invite_id), body: lines.join("\n") };
}

export function formatRejectionNotice(problems: Problem[], warnings: Problem[]): { subject: string; body: string } {
  const lines: string[] = [
    "Your roster upload was rejected. Nothing has been sent to any creator.",
    "",
    `Please fix these ${problems.length} problem${problems.length === 1 ? "" : "s"} and upload the file again:`,
    "",
  ];
  problems.forEach((p, i) => {
    const where = [p.sheet, p.row ? `row ${p.row}` : null, p.field].filter(Boolean).join(", ");
    lines.push(`${i + 1}. ${truncate(p.message, 400)}${where ? ` [${where}]` : ""}`);
  });
  if (warnings.length > 0) {
    lines.push("", "Also worth a look (these do not block the upload):");
    warnings.forEach((w) => lines.push(`- ${truncate(w.message, 300)}`));
  }
  return { subject: REJECTION_SUBJECT, body: lines.join("\n") };
}
