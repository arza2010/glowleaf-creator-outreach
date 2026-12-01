// Fee parsing and formatting. Pure.

/**
 * Parse a fee from a spreadsheet cell. Accepts numbers and numeric text ("10000", "10,000", " 9500.50 ").
 * Anything else ("10k", "ten thousand", "₹10,000", "", null) returns null.
 */
export function parseFee(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "") return null;
  // plain digits with optional decimals, or comma-grouped thousands (western or Indian grouping)
  const plain = /^\d+(\.\d+)?$/;
  const western = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
  const indian = /^\d{1,2}(,\d{2})*,\d{3}(\.\d+)?$/;
  if (!plain.test(text) && !western.test(text) && !indian.test(text)) return null;
  const n = Number(text.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A fee as a plain number string for the summary: 12000 -> "12000". No commas, no currency. */
export function formatPlain(fee: number): string {
  return Number.isInteger(fee) ? String(fee) : String(Math.round(fee * 100) / 100);
}

/** A fee for a creator email: 12000 -> "INR 12,000". The label is configurable (assumption A4). */
export function formatMoney(fee: number, currencyLabel: string): string {
  const n = Number.isInteger(fee) ? fee.toLocaleString("en-US") : fee.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${currencyLabel} ${n}`;
}
