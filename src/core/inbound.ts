// Pure helpers for reading replies that arrive as real email (owner requirement: creators reply by email).

/** Candidate invite IDs in a subject: "Re: [INV-001] Collaboration invite: X" -> ["INV-001"]. */
export function extractInviteTags(subject: string): string[] {
  const out: string[] = [];
  for (const m of subject.matchAll(/\[([^\[\]\s]{1,40})\]/g)) out.push(m[1].toUpperCase());
  return out;
}

const QUOTE_MARKERS: RegExp[] = [
  /^On\s[\s\S]{0,300}?\swrote:\s*$/m, // Gmail, Apple Mail: "On Tue, 1 Dec 2026 at 11:00, X <x@y> wrote:"
  /^-{2,}\s*Original Message\s*-{2,}\s*$/im, // Outlook
  /^_{5,}\s*$/m, // Outlook divider
  /^From:\s.+\r?\n(?:Sent|Date):\s.+/im, // Outlook header block
  /^Le\s[\s\S]{0,300}?\sa écrit\s?:\s*$/m,
  /^>?\s*-{2,}\s*Forwarded message\s*-{2,}/im,
];

function dropSignature(text: string): string {
  return text
    .replace(/\n--\s*\n[\s\S]*$/, "") // "-- " signature delimiter
    .replace(/\n?Sent from my (?:iPhone|iPad|Android|Galaxy|mobile)[^\n]*$/i, "")
    .trim();
}

/** The creator's own words: quoted history, signatures from phones and our own offer text are cut off. */
export function stripQuotedReply(raw: string): string {
  const text = raw.replace(/\r\n?/g, "\n");
  let cut = text.length;
  let cutEnd = text.length;
  let gmailStyle = false;
  for (const [i, re] of QUOTE_MARKERS.entries()) {
    const m = re.exec(text);
    if (m && m.index < cut) {
      cut = m.index;
      cutEnd = m.index + m[0].length;
      gmailStyle = i === 0 || i === 4; // "On ... wrote:" / French variant: the quote that follows is `>`-prefixed
    }
  }
  const unquoted = (t: string) => t.split("\n").filter((line) => !/^\s*>/.test(line)).join("\n");
  const top = dropSignature(unquoted(text.slice(0, cut)));
  if (top !== "") return top;
  // Bottom-posted: the reply sits BELOW the quoted block. Only for `>`-quoting clients, where the quote is unambiguous.
  if (gmailStyle) return dropSignature(unquoted(text.slice(cutEnd)));
  return "";
}

const AUTOMATED_SENDER = /^(?:mailer-daemon|postmaster|no-?reply|donotreply|do-not-reply|bounce[s]?|notifications?)@/i;

/** Mail that is clearly not a person replying: bounces, auto-responders, list mail. */
export function looksAutomated(msg: { from: string; autoSubmitted?: string | null; precedence?: string | null; xAutoreply?: boolean; ours?: boolean }): boolean {
  if (msg.ours) return true; // a copy of mail this app sent (it carries our X-Glowleaf-Kind header)
  if (AUTOMATED_SENDER.test(msg.from)) return true;
  if (msg.autoSubmitted && msg.autoSubmitted.toLowerCase() !== "no") return true;
  if (msg.precedence && /^(bulk|junk|auto_reply|list)$/i.test(msg.precedence.trim())) return true;
  return !!msg.xAutoreply;
}
