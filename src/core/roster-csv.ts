// Read a CSV roster into the same plain rows an Excel roster gives (assumption A22). Pure: bytes in, data out.
//
// An Excel roster has two sheets. A CSV is one table, so it is FLAT: one row per invitation, carrying that
// creator's details too. The same creator on several rows is fine; their details are read from the first row and
// any later row that disagrees is reported. After this step the normal validator does all the judging, so every
// rule (fees, emails, dates, duplicates, "nothing is sent if anything is wrong") is exactly the same as for Excel.

import { isZipContainer } from "./filetype";
import { CREATOR_COLUMNS, INVITATION_COLUMNS, MAX_FILE_BYTES, MAX_INVITATIONS, normaliseHeader, parseRoster, type CellValue, type RawRoster, type RawRow, type RawSheet } from "./roster";
import type { Problem } from "./types";

export const CSV_COLUMNS = [...INVITATION_COLUMNS, "name", "email", "niche", "standard_fee", "max_fee"] as const;

// Friendly header spellings people export or type.
const ALIASES: Record<string, string> = {
  creator_name: "name",
  creator_email: "email",
  creator_niche: "niche",
  standard: "standard_fee",
  max: "max_fee",
  maximum_fee: "max_fee",
  approved_max_fee: "max_fee",
  manager: "manager_email",
  deadline: "post_deadline",
  invitation_id: "invite_id",
  id: "creator_id",
};

const KNOWN = new Set<string>([...CSV_COLUMNS, ...Object.keys(ALIASES)]);
const DELIMITERS = [",", ";", "\t"] as const;

function decode(bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes); // old Excel "CSV (Comma delimited)" files
  }
  if (text.includes("\u0000")) return null; // binary, not text
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function pickDelimiter(headerLine: string): string {
  let best = ",";
  let bestCount = 0;
  for (const d of DELIMITERS) {
    const n = headerLine.split(d).length - 1;
    if (n > bestCount) {
      best = d;
      bestCount = n;
    }
  }
  return best;
}

interface Record_ {
  line: number; // physical line where the record starts (header = 1), like an Excel row number
  cells: string[];
}

/** RFC 4180 style: quotes, doubled quotes, delimiters and line breaks inside quotes, CRLF or LF. */
function splitRecords(text: string, delim: string): Record_[] {
  const out: Record_[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  const endCell = () => {
    cells.push(cell);
    cell = "";
  };
  const endRecord = () => {
    endCell();
    out.push({ line: startLine, cells });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === "") inQuotes = true;
    else if (ch === delim) endCell();
    else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      line++;
      endRecord();
      startLine = line;
    } else if (ch === "\n") {
      line++;
      endRecord();
      startLine = line;
    } else cell += ch;
  }
  if (cell !== "" || cells.length > 0) endRecord();
  return out;
}

function headerOf(text: string): { names: string[]; delim: string } | null {
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? "";
  const delim = pickDelimiter(firstLine);
  const first = splitRecords(firstLine, delim)[0];
  if (!first || first.cells.length < 2) return null;
  return { names: first.cells.map((c) => canonical(normaliseHeader(c))), delim };
}

const canonical = (h: string) => ALIASES[h] ?? h;

/** Is this text a roster-shaped CSV? Needs real text, 2+ columns and at least one roster column name in the header. */
export function looksLikeCsv(bytes: Uint8Array): boolean {
  const text = decode(bytes);
  if (text === null) return false;
  const h = headerOf(text);
  return !!h && h.names.some((n) => KNOWN.has(n));
}

const asCell = (v: string): CellValue => {
  const t = v.trim();
  return t === "" ? null : t;
};

const sameText = (a: CellValue, b: CellValue) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** Parse a CSV roster. Never throws. Call only after looksLikeCsv. */
export function parseCsvRoster(bytes: Uint8Array): RawRoster {
  const empty: RawRoster = { creators: null, invitations: null, fatal: [], source: "csv" };
  const text = decode(bytes);
  const h = text === null ? null : headerOf(text);
  if (text === null || h === null) return { ...empty, fatal: [{ code: "NOT_AN_EXCEL_FILE", sheet: null, row: null, field: null, message: "This file could not be read as an Excel .xlsx workbook or a CSV roster." }] };

  const records = splitRecords(text, h.delim);
  const header = records[0];
  const colIndex: Record<string, number> = {};
  header.cells.forEach((c, i) => {
    const name = canonical(normaliseHeader(c));
    if (name !== "" && !(name in colIndex)) colIndex[name] = i; // first column with a given name wins
  });
  const present = (cols: readonly string[]) => cols.filter((c) => c in colIndex);

  const invCols = present(INVITATION_COLUMNS);
  const creCols = present(CREATOR_COLUMNS);
  const invRows: RawRow[] = [];
  const creRows: RawRow[] = [];
  const creById = new Map<string, RawRow>();
  const problems: Problem[] = [];
  let overLimit = false;

  for (const rec of records.slice(1)) {
    const get = (col: string): CellValue => (col in colIndex ? asCell(rec.cells[colIndex[col]] ?? "") : null);
    const inv: Record<string, CellValue> = {};
    for (const c of invCols) inv[c] = get(c);
    const cre: Record<string, CellValue> = {};
    for (const c of creCols) cre[c] = get(c);
    const blank = Object.values(inv).every((v) => v === null) && Object.values(cre).every((v) => v === null);
    if (blank) continue;
    if (invRows.length >= MAX_INVITATIONS) {
      overLimit = true;
      break;
    }
    invRows.push({ row: rec.line, values: inv });

    const id = cre.creator_id ?? inv.creator_id ?? null;
    if (id === null) continue; // the validator reports the missing creator_id on this row
    const key = String(id).toLowerCase();
    const seen = creById.get(key);
    if (!seen) {
      const row: RawRow = { row: rec.line, values: { ...cre, creator_id: id } };
      creById.set(key, row);
      creRows.push(row);
      continue;
    }
    for (const col of creCols) {
      const a = seen.values[col];
      const b = cre[col];
      if (b === null) continue;
      if (a === null || a === undefined) seen.values[col] = b; // a later row fills a blank
      else if (!sameText(a, b) && String(a).replace(/,/g, "") !== String(b).replace(/,/g, "")) {
        problems.push({
          code: "DUPLICATE_CREATOR_ID",
          sheet: "Creators",
          row: rec.line,
          field: col,
          message: `Creator ${String(id)} has a different ${col} on Creators rows ${seen.row} and ${rec.line} ("${String(a)}" and "${String(b)}"). Use the same details on every row for one creator.`,
        });
      }
    }
  }

  if (overLimit) problems.push({ code: "TOO_MANY_ROWS", sheet: "Invitations", row: null, field: null, message: `The Invitations sheet has more than ${MAX_INVITATIONS} invitations. Split it into smaller campaigns.` });

  const creators: RawSheet = { name: "Creators", columns: creCols, rows: creRows };
  const invitations: RawSheet = { name: "Invitations", columns: invCols, rows: invRows };
  return { creators, invitations, fatal: problems, source: "csv" };
}

/** The validator speaks of sheets. For a CSV, say "CSV" and "row N" so the manager is not told to fix a sheet that does not exist. */
export function describeForCsv(list: Problem[]): Problem[] {
  return list.map((p) => ({
    ...p,
    sheet: p.sheet === null ? null : "CSV",
    message: p.message
      .replace(/The "(?:Creators|Invitations)" sheet has no "(\w+)" column\. Add "\w+" to row 1 \(see the template\)\./, 'The CSV has no "$1" column. Add "$1" to the header row (see the CSV template).')
      .replace(/The "Invitations" sheet has no invitations\./, "The CSV has no invitation rows.")
      .replace(/(?:Creators|Invitations) rows? (\d+)(?: and (\d+))?/g, (_m, a, b) => (b ? `CSV rows ${a} and ${b}` : `CSV row ${a}`))
      .replace(/(?:on|in) the (?:Creators|Invitations) sheet/g, "in the CSV")
      .replace(/The (?:Creators|Invitations) sheet/g, "The CSV")
      .replace(/the (?:Creators|Invitations) sheet/g, "the CSV"),
  }));
}

/** One entry point for uploads: a ZIP is an Excel workbook, roster-shaped text is a CSV, anything else is not a roster. */
export async function parseUpload(bytes: Uint8Array): Promise<RawRoster> {
  if (bytes.byteLength > 0 && bytes.byteLength <= MAX_FILE_BYTES && !isZipContainer(bytes) && looksLikeCsv(bytes)) return parseCsvRoster(bytes);
  return parseRoster(bytes);
}
