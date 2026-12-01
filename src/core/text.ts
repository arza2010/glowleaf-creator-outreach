// Small text helpers shared by validation, templates and the HTTP layer. Pure.

const EMAIL_RE =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** Basic syntax check for an email address (spec 3.2: INVALID_EMAIL). Not a deliverability check. */
export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

/** Lower-case, trimmed form used to compare addresses. */
export function normEmail(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * The address a person's mail actually comes from. Gmail delivers name+tag@gmail.com to name@gmail.com and replies come
 * from the base address, and Gmail ignores dots in the name. Used ONLY to recognise who a reply is from, never to decide who we may email.
 */
export function canonicalEmail(value: string): string {
  const [localRaw = "", domainRaw = ""] = normEmail(value).split("@");
  const domain = domainRaw === "googlemail.com" ? "gmail.com" : domainRaw;
  let local = localRaw.split("+")[0];
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

/** First word of a name, or null if there is no usable name. "Zoë D'Souza" -> "Zoë". */
export function firstName(name: string | null | undefined): string | null {
  if (!name) return null;
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first === "" ? null : first;
}

// Control characters plus the Unicode line/paragraph separators (written as escapes in a string on purpose).
const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f\\u2028\\u2029]+", "g");

/** Make text safe for a one-line email header: no line breaks, collapsed spaces, capped length. */
export function oneLine(text: string, max = 120): string {
  const flat = text.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1).trimEnd() + "…" : flat;
}

/** Cut long text for logs and event lines. */
export function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

/** Normalise an invite ID for lookups: "  inv-001 " -> "INV-001". */
export function normInviteId(value: string): string {
  return value.trim().toUpperCase();
}
