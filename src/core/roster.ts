// Read an .xlsx file into plain rows (spec section 3 and 3.1). No I/O: takes bytes, returns data.
// This step only reads and normalises. Judging the content is validate.ts.

import ExcelJS from "exceljs";
import type { Problem } from "./types";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_INVITATIONS = 500;
export const MAX_CREATOR_ROWS = 5000;
const MAX_COLUMNS = 60;
const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024; // guard against zip bombs

export const CREATOR_COLUMNS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
export const INVITATION_COLUMNS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

/** A cell value after normalisation: trimmed text, number, boolean, Date, or null for blank. */
export type CellValue = string | number | boolean | Date | null;

export interface RawRow {
  row: number; // Excel row number
  values: Record<string, CellValue>; // keyed by normalised header
}

export interface RawSheet {
  name: string; // the real sheet name in the file
  columns: string[]; // normalised headers present in row 1
  rows: RawRow[]; // non-blank data rows only
}

export interface RawRoster {
  creators: RawSheet | null;
  invitations: RawSheet | null;
  /** File-level problems found while reading (empty, not Excel, too big, too many rows). */
  fatal: Problem[];
  /** Set when the roster came from a CSV (assumption A22), so messages say "CSV row 3" instead of naming sheets. */
  source?: "csv";
}

/** "  Creator ID " -> "creator_id" */
export function normaliseHeader(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, "_");
}

function fatal(code: Problem["code"], message: string): Problem {
  return { code, sheet: null, row: null, field: null, message };
}

/** Sum of the declared uncompressed sizes in a zip, read from its central directory. null if it is not a readable zip. */
export function declaredUnzippedSize(buf: Uint8Array): number | null {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const minEocd = 22;
  if (buf.byteLength < minEocd) return null;
  let eocd = -1;
  for (let i = buf.byteLength - minEocd; i >= Math.max(0, buf.byteLength - minEocd - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = dv.getUint16(eocd + 10, true);
  let offset = dv.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > buf.byteLength || dv.getUint32(offset, true) !== 0x02014b50) return null;
    const size = dv.getUint32(offset + 24, true);
    if (size === 0xffffffff) return Number.POSITIVE_INFINITY; // zip64: treat as too big
    total += size;
    offset += 46 + dv.getUint16(offset + 28, true) + dv.getUint16(offset + 30, true) + dv.getUint16(offset + 32, true);
  }
  return total;
}

/** Turn whatever exceljs gives for a cell into a plain value. Formula cells use their cached result. */
function toCellValue(v: unknown): CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") {
    const t = v.trim();
    return t === "" ? null : t;
  }
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) {
      return toCellValue(o.richText.map((p) => (p as { text?: string }).text ?? "").join(""));
    }
    if ("result" in o) return toCellValue(o.result); // formula or shared formula: cached value only
    if ("text" in o) return toCellValue(o.text); // hyperlink
    if ("error" in o) return null;
  }
  return null;
}

function readSheet(ws: ExcelJS.Worksheet, rowLimit: number): { sheet: RawSheet; overLimit: boolean } {
  const header = ws.getRow(1);
  const columns: string[] = [];
  const colIndex: Record<string, number> = {};
  const lastCol = Math.min(Math.max(ws.columnCount, header.cellCount), MAX_COLUMNS);
  for (let c = 1; c <= lastCol; c++) {
    const name = normaliseHeader(toCellValue(header.getCell(c).value));
    if (name === "") continue;
    if (!(name in colIndex)) {
      colIndex[name] = c; // first column with a given name wins
      columns.push(name);
    }
  }
  const rows: RawRow[] = [];
  let overLimit = false;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1 || overLimit) return;
    const values: Record<string, CellValue> = {};
    let blank = true;
    for (const name of columns) {
      const v = toCellValue(row.getCell(colIndex[name]).value);
      values[name] = v;
      if (v !== null) blank = false;
    }
    if (blank) return;
    if (rows.length >= rowLimit) {
      overLimit = true;
      return;
    }
    rows.push({ row: rowNumber, values });
  });
  return { sheet: { name: ws.name, columns, rows }, overLimit };
}

/** Parse an uploaded file. Never throws: every failure becomes a `fatal` problem. */
export async function parseRoster(bytes: Uint8Array): Promise<RawRoster> {
  const empty: RawRoster = { creators: null, invitations: null, fatal: [] };
  if (bytes.byteLength === 0) {
    return { ...empty, fatal: [fatal("EMPTY_FILE", "The uploaded file is empty (0 bytes). Please upload the roster as an .xlsx or .csv file.")] };
  }
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return {
      ...empty,
      fatal: [fatal("FILE_TOO_LARGE", `The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB. Please upload a smaller roster.`)],
    };
  }
  const notExcel = fatal(
    "NOT_AN_EXCEL_FILE",
    "This file could not be opened as an Excel .xlsx workbook or read as a CSV roster. Save the roster as .xlsx (see the template) or as a .csv with a header row, and upload it again.",
  );
  const unzipped = declaredUnzippedSize(bytes);
  if (unzipped === null) return { ...empty, fatal: [notExcel] };
  if (unzipped > MAX_UNZIPPED_BYTES) {
    return { ...empty, fatal: [fatal("FILE_TOO_LARGE", "The workbook expands to an unreasonable size. Please upload a normal roster .xlsx.")] };
  }

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch {
    return { ...empty, fatal: [notExcel] };
  }
  if (wb.worksheets.length === 0) return { ...empty, fatal: [notExcel] };

  const find = (wanted: string) => wb.worksheets.find((w) => w.name.trim().toLowerCase() === wanted);
  const problems: Problem[] = [];
  let creators: RawSheet | null = null;
  let invitations: RawSheet | null = null;
  try {
    const cws = find("creators");
    const iws = find("invitations");
    if (cws) {
      const r = readSheet(cws, MAX_CREATOR_ROWS);
      creators = r.sheet;
      if (r.overLimit) {
        problems.push({ ...fatal("TOO_MANY_ROWS", `The Creators sheet has more than ${MAX_CREATOR_ROWS} rows. Split the roster into smaller files.`), sheet: cws.name });
      }
    }
    if (iws) {
      const r = readSheet(iws, MAX_INVITATIONS);
      invitations = r.sheet;
      if (r.overLimit) {
        problems.push({ ...fatal("TOO_MANY_ROWS", `The Invitations sheet has more than ${MAX_INVITATIONS} invitations. Split it into smaller campaigns.`), sheet: iws.name });
      }
    }
  } catch {
    return { ...empty, fatal: [notExcel] };
  }
  return { creators, invitations, fatal: problems };
}
