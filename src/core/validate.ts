// Judge a parsed roster (spec section 3.2). Collects ALL problems, never stops at the first. Pure.

import { parseFee } from "./money";
import { CREATOR_COLUMNS, INVITATION_COLUMNS, type CellValue, type RawRoster, type RawRow, type RawSheet } from "./roster";
import { isValidEmail, normEmail } from "./text";
import type { CreatorRow, InvitationRow, Problem, ProblemCode, Roster } from "./types";

export interface ValidationResult {
  errors: Problem[];
  warnings: Problem[];
  /** Present only when there are no errors. */
  roster: Roster | null;
  /** Distinct, syntactically valid manager emails found anywhere in the file (used for the rejection notice). */
  manager_emails: string[];
}

const SHEET_CREATORS = "Creators";
const SHEET_INVITATIONS = "Invitations";

/** Text form of a cell, or null if blank. Numbers and dates become text. */
function asText(v: CellValue | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const t = String(v).trim();
  return t === "" ? null : t;
}

function validCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Accepts Excel dates, YYYY-MM-DD and DD/MM/YYYY. Returns YYYY-MM-DD or null (spec 3.1). */
export function parseDeadline(v: CellValue | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    const y = v.getUTCFullYear();
    return validCalendarDate(y, v.getUTCMonth() + 1, v.getUTCDate()) ? `${y}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}` : null;
  }
  if (typeof v !== "string") return null;
  const t = v.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return validCalendarDate(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return validCalendarDate(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  return null;
}

function sheetRank(p: Problem): number {
  return p.sheet === null ? 0 : p.sheet === SHEET_CREATORS ? 1 : 2;
}

export function validateRoster(raw: RawRoster, today: string): ValidationResult {
  const errors: Problem[] = [...raw.fatal];
  const warnings: Problem[] = [];

  const err = (code: ProblemCode, sheet: string | null, row: number | null, field: string | null, message: string, invite_id?: string) => {
    errors.push({ code, sheet, row, field, message, ...(invite_id ? { invite_id } : {}) });
  };
  const warn = (code: ProblemCode, sheet: string | null, row: number | null, field: string | null, message: string, invite_id?: string) => {
    warnings.push({ code, sheet, row, field, message, ...(invite_id ? { invite_id } : {}) });
  };

  // Manager emails found anywhere, so a rejected file can still be reported to someone.
  const managerEmails: string[] = [];
  const seenManagers = new Set<string>();
  if (raw.invitations && raw.invitations.columns.includes("manager_email")) {
    for (const r of raw.invitations.rows) {
      const e = asText(r.values.manager_email);
      if (e && isValidEmail(e) && !seenManagers.has(normEmail(e))) {
        seenManagers.add(normEmail(e));
        managerEmails.push(e);
      }
    }
  }

  if (raw.fatal.some((p) => ["EMPTY_FILE", "NOT_AN_EXCEL_FILE", "FILE_TOO_LARGE"].includes(p.code))) {
    return { errors, warnings, roster: null, manager_emails: managerEmails };
  }

  // ---- Sheets and columns ----
  const checkSheet = (sheet: RawSheet | null, name: string, required: readonly string[]): RawSheet | null => {
    if (!sheet) {
      err("MISSING_SHEET", null, null, null, `The workbook has no "${name}" sheet. Add a sheet named "${name}" (see the template).`);
      return null;
    }
    for (const col of required) {
      if (!sheet.columns.includes(col)) {
        err("MISSING_COLUMN", name, 1, col, `The "${name}" sheet has no "${col}" column. Add "${col}" to row 1 (see the template).`);
      }
    }
    return sheet;
  };
  const creatorsSheet = checkSheet(raw.creators, SHEET_CREATORS, CREATOR_COLUMNS);
  const invitationsSheet = checkSheet(raw.invitations, SHEET_INVITATIONS, INVITATION_COLUMNS);
  const has = (s: RawSheet | null, col: string) => !!s && s.columns.includes(col);

  if (invitationsSheet && invitationsSheet.rows.length === 0 && !raw.fatal.some((p) => p.code === "TOO_MANY_ROWS")) {
    err("EMPTY_INVITATIONS", SHEET_INVITATIONS, null, null, 'The "Invitations" sheet has no invitations. Add at least one row below the header.');
  }

  // ---- Creators sheet ----
  type CreatorInfo = { row: number; data: Partial<CreatorRow> & { creator_id: string }; rawEmail: string | null; rawName: string | null };
  const creatorsById = new Map<string, CreatorInfo>();
  if (creatorsSheet) {
    for (const r of creatorsSheet.rows) {
      const id = asText(r.values.creator_id);
      const label = id ? `Creator ${id} (Creators row ${r.row})` : `Creators row ${r.row}`;
      if (has(creatorsSheet, "creator_id") && !id) {
        err("MISSING_VALUE", SHEET_CREATORS, r.row, "creator_id", `Creators row ${r.row} has no creator_id. Give every creator a unique ID.`);
        continue;
      }
      if (!id) continue;
      const key = id.toLowerCase();
      const existing = creatorsById.get(key);
      if (existing) {
        err("DUPLICATE_CREATOR_ID", SHEET_CREATORS, r.row, "creator_id", `Creator ID ${id} appears twice (Creators rows ${existing.row} and ${r.row}). Every creator_id must be unique.`);
        continue;
      }

      const std = checkFee(r, "standard_fee", label, creatorsSheet);
      const max = checkFee(r, "max_fee", label, creatorsSheet);
      if (std !== undefined && max !== undefined && std !== null && max !== null && max < std) {
        err("MAX_BELOW_STANDARD", SHEET_CREATORS, r.row, "max_fee", `${label}: max_fee (${max}) is lower than standard_fee (${std}). The approved maximum cannot be below the standard fee.`);
      }
      creatorsById.set(key, {
        row: r.row,
        rawEmail: asText(r.values.email),
        rawName: asText(r.values.name),
        data: {
          creator_id: id,
          name: asText(r.values.name),
          email: asText(r.values.email),
          niche: asText(r.values.niche),
          ...(std ? { standard_fee: std } : {}),
          ...(max ? { max_fee: max } : {}),
        },
      });
    }
  }

  function checkFee(r: RawRow, field: "standard_fee" | "max_fee", label: string, sheet: RawSheet): number | null | undefined {
    if (!has(sheet, field)) return undefined; // column missing: already reported
    const cell = r.values[field];
    if (cell === null || cell === undefined) {
      err("MISSING_VALUE", SHEET_CREATORS, r.row, field, `${label} has no ${field}. Enter the fee as a number, for example 10000.`);
      return null;
    }
    const fee = parseFee(cell);
    if (fee === null) {
      err("INVALID_FEE", SHEET_CREATORS, r.row, field, `${label} has an invalid ${field} ("${String(cell)}"). Use a positive number such as 10000, with no currency symbol or text.`);
      return null;
    }
    return fee;
  }

  // ---- Invitations sheet ----
  const invitedCreatorKeys = new Map<string, string>(); // creator key -> first invite id
  const seenInvites = new Map<string, number>();
  const invitationRows: InvitationRow[] = [];
  const today10 = today;
  const managersFound = new Map<string, string>();

  if (invitationsSheet) {
    for (const r of invitationsSheet.rows) {
      const v = r.values;
      const inviteId = asText(v.invite_id);
      const label = inviteId ? `${inviteId} (row ${r.row})` : `Invitations row ${r.row}`;
      let rowOk = true;

      for (const field of INVITATION_COLUMNS) {
        if (!has(invitationsSheet, field)) continue;
        if (asText(v[field]) === null) {
          rowOk = false;
          err("MISSING_VALUE", SHEET_INVITATIONS, r.row, field, missingMessage(field, label), inviteId ?? undefined);
        }
      }

      if (inviteId) {
        const key = inviteId.toUpperCase();
        const first = seenInvites.get(key);
        if (first !== undefined) {
          rowOk = false;
          err("DUPLICATE_INVITE_ID", SHEET_INVITATIONS, r.row, "invite_id", `Invite ID ${inviteId} appears twice (rows ${first} and ${r.row}). Every invite_id must be unique.`, inviteId);
        } else {
          seenInvites.set(key, r.row);
        }
      }

      const creatorId = asText(v.creator_id);
      if (creatorId && creatorsSheet) {
        const key = creatorId.toLowerCase();
        if (!creatorsById.has(key)) {
          rowOk = false;
          err("UNKNOWN_CREATOR", SHEET_INVITATIONS, r.row, "creator_id", `${label} refers to creator ${creatorId}, who is not on the Creators sheet. Add ${creatorId} to Creators or correct the creator_id.`, inviteId ?? undefined);
        } else if (!invitedCreatorKeys.has(key)) {
          invitedCreatorKeys.set(key, inviteId ?? `row ${r.row}`);
        }
      }

      const mgr = asText(v.manager_email);
      if (mgr) {
        if (!isValidEmail(mgr)) {
          rowOk = false;
          err("INVALID_EMAIL", SHEET_INVITATIONS, r.row, "manager_email", `${label} has an invalid manager_email ("${mgr}"). Use an address like name@company.com.`, inviteId ?? undefined);
        } else if (!managersFound.has(normEmail(mgr))) {
          managersFound.set(normEmail(mgr), mgr);
        }
      }

      const deadlineCell = v.post_deadline;
      let deadline: string | null = null;
      if (asText(deadlineCell) !== null) {
        deadline = parseDeadline(deadlineCell);
        if (deadline === null) {
          rowOk = false;
          err("INVALID_DATE", SHEET_INVITATIONS, r.row, "post_deadline", `${label} has a post_deadline that is not a date ("${asText(deadlineCell)}"). Use YYYY-MM-DD, for example 2026-12-15.`, inviteId ?? undefined);
        } else if (deadline < today10) {
          warn("PAST_DEADLINE", SHEET_INVITATIONS, r.row, "post_deadline", `${label} has a post_deadline (${deadline}) that is already in the past. The invitation will still be sent.`, inviteId ?? undefined);
        }
      }

      if (rowOk && inviteId && creatorId && mgr && deadline) {
        invitationRows.push({
          invite_id: inviteId,
          creator_id: creatorId,
          campaign: asText(v.campaign)!,
          deliverables: asText(v.deliverables)!,
          post_deadline: deadline,
          manager_email: mgr,
        });
      }
    }
  }

  // ---- Creator checks that depend on who is invited ----
  for (const [key, info] of creatorsById) {
    const invited = invitedCreatorKeys.get(key);
    const label = `Creator ${info.data.creator_id} (Creators row ${info.row})`;
    const email = info.rawEmail;
    if (has(creatorsSheet, "email")) {
      if (email === null) {
        if (invited) {
          err("MISSING_VALUE", SHEET_CREATORS, info.row, "email", `${label}, invited as ${invited}, has no email. Creators can only be reached by email, so add one.`, invited);
        } else {
          warn("CREATOR_NO_EMAIL_UNINVITED", SHEET_CREATORS, info.row, "email", `${label} has no email. They are not invited in this campaign, so this is fine, but add an email before inviting them.`);
        }
      } else if (!isValidEmail(email)) {
        err("INVALID_EMAIL", SHEET_CREATORS, info.row, "email", `${label} has an invalid email ("${email}"). Use an address like name@example.com.`, invited);
      }
    }
    if (invited && has(creatorsSheet, "name") && info.rawName === null) {
      warn("CREATOR_NAME_MISSING", SHEET_CREATORS, info.row, "name", `${label} has no name. The email will greet them with "Hi there".`, invited);
    }
  }

  if (managersFound.size > 1) {
    warn("MULTIPLE_MANAGERS", SHEET_INVITATIONS, null, "manager_email", `This file has ${managersFound.size} different manager emails (${[...managersFound.values()].join(", ")}). Each manager will get one summary containing only their own invitations.`);
  }

  const order = (a: Problem, b: Problem) => sheetRank(a) - sheetRank(b) || (a.row ?? 0) - (b.row ?? 0);
  errors.sort(order);
  warnings.sort(order);

  if (errors.length > 0) return { errors, warnings, roster: null, manager_emails: managerEmails };

  const creators: CreatorRow[] = [];
  for (const info of creatorsById.values()) {
    creators.push({
      creator_id: info.data.creator_id,
      name: info.data.name ?? null,
      email: info.data.email ?? null,
      niche: info.data.niche ?? null,
      standard_fee: info.data.standard_fee!,
      max_fee: info.data.max_fee!,
    });
  }
  return { errors, warnings, roster: { creators, invitations: invitationRows }, manager_emails: managerEmails };
}

function missingMessage(field: string, label: string): string {
  switch (field) {
    case "manager_email":
      return `${label} has no manager_email. Add the email of the brand manager to report to.`;
    case "creator_id":
      return `${label} has no creator_id. Say which creator is invited.`;
    case "invite_id":
      return `${label} has no invite_id. Give every invitation a unique ID such as INV-001.`;
    case "post_deadline":
      return `${label} has no post_deadline. Add the posting deadline, for example 2026-12-15.`;
    default:
      return `${label} has no ${field}. Fill it in.`;
  }
}
