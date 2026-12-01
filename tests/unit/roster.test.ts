import { describe, expect, it } from "vitest";
import { parseRoster, declaredUnzippedSize } from "@/core/roster";
import { parseDeadline, validateRoster } from "@/core/validate";
import { parseFee, formatMoney, formatPlain } from "@/core/money";
import { FIXED_TODAY, expectedRosters, readRoster } from "../helpers/fixtures";

const sorted = (codes: string[]) => [...new Set(codes)].sort();

async function run(rel: string) {
  const raw = await parseRoster(readRoster(rel));
  return validateRoster(raw, FIXED_TODAY);
}

describe("every roster fixture matches expected.json", () => {
  const files = Object.keys(expectedRosters);
  it("covers all 25 files", () => expect(files).toHaveLength(25));

  it.each(files)("%s", async (file) => {
    const exp = expectedRosters[file];
    const res = await run(file);
    expect(sorted(res.errors.map((e) => e.code))).toEqual(sorted(exp.error_codes));
    if (exp.valid) {
      expect(res.errors).toEqual([]);
      expect(sorted(res.warnings.map((w) => w.code))).toEqual(sorted(exp.warning_codes ?? []));
      expect(res.roster?.invitations).toHaveLength(exp.invitations!);
    } else {
      expect(res.roster).toBeNull();
    }
  });
});

describe("error objects", () => {
  it("carry code, sheet, row, field and a message", async () => {
    const res = await run("invalid/unknown_creator.xlsx");
    expect(res.errors).toHaveLength(1);
    const e = res.errors[0];
    expect(e).toMatchObject({ code: "UNKNOWN_CREATOR", sheet: "Invitations", row: 4, field: "creator_id", invite_id: "INV-003" });
    expect(e.message).toContain("INV-003");
    expect(e.message).toContain("C999");
  });

  it("multiple_problems.xlsx reports all four problems at once", async () => {
    const res = await run("invalid/multiple_problems.xlsx");
    expect(res.errors).toHaveLength(4);
    const by = (code: string) => res.errors.filter((e) => e.code === code);
    expect(by("MISSING_VALUE").map((e) => [e.sheet, e.row, e.field]).sort()).toEqual([
      ["Creators", 3, "email"],
      ["Invitations", 2, "manager_email"],
    ]);
    expect(by("INVALID_FEE")).toHaveLength(1);
    expect(by("INVALID_FEE")[0]).toMatchObject({ sheet: "Creators", row: 4, field: "standard_fee" });
    expect(by("UNKNOWN_CREATOR")[0]).toMatchObject({ invite_id: "INV-004", row: 5 });
  });

  it("rejected files still report the manager emails found, for the rejection notice", async () => {
    const res = await run("invalid/unknown_creator.xlsx");
    expect(res.manager_emails.length).toBeGreaterThan(0);
  });
});

describe("official sample", () => {
  it("parses into one creator and one invitation", async () => {
    const res = await run("valid/01_official_sample.xlsx");
    expect(res.roster?.creators[0]).toMatchObject({ creator_id: "C001", standard_fee: 10000, max_fee: 14000 });
    expect(res.roster?.invitations[0]).toMatchObject({ invite_id: "INV-001", post_deadline: "2026-12-15", campaign: "Glow Serum Launch" });
  });

  it("messy file: headers, sheet names and text fees are normalised", async () => {
    const res = await run("valid/07_messy_but_valid.xlsx");
    expect(res.roster?.creators.map((c) => [c.creator_id, c.standard_fee, c.max_fee])).toEqual([
      ["C001", 10000, 14000],
      ["C002", 8000, 11000],
      ["C003", 12000, 16000],
    ]);
  });

  it("PAST_DEADLINE is a warning once the date has passed", async () => {
    const raw = await parseRoster(readRoster("valid/01_official_sample.xlsx"));
    const res = validateRoster(raw, "2027-01-01");
    expect(res.errors).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toEqual(["PAST_DEADLINE"]);
  });
});

describe("bad input never throws", () => {
  it("random bytes", async () => {
    const raw = await parseRoster(new Uint8Array([1, 2, 3, 4, 5]));
    expect(raw.fatal[0].code).toBe("NOT_AN_EXCEL_FILE");
  });
  it("a zip that is not a workbook", async () => {
    // minimal empty zip: end-of-central-directory record only
    const eocd = new Uint8Array(22);
    new DataView(eocd.buffer).setUint32(0, 0x06054b50, true);
    const raw = await parseRoster(eocd);
    expect(raw.fatal[0].code).toBe("NOT_AN_EXCEL_FILE");
  });
  it("too large", async () => {
    const raw = await parseRoster(new Uint8Array(5 * 1024 * 1024 + 1));
    expect(raw.fatal[0].code).toBe("FILE_TOO_LARGE");
  });
  it("declaredUnzippedSize returns null for non-zips", () => {
    expect(declaredUnzippedSize(new Uint8Array(100))).toBeNull();
  });
});

describe("money", () => {
  it("parses numbers and numeric text", () => {
    expect(parseFee(10000)).toBe(10000);
    expect(parseFee("10000")).toBe(10000);
    expect(parseFee(" 10,000 ")).toBe(10000);
    expect(parseFee("1,20,000")).toBe(120000);
    expect(parseFee("9500.50")).toBe(9500.5);
  });
  it("rejects everything else", () => {
    for (const bad of ["abc", "10k", "₹10,000", "", null, undefined, 0, -5, NaN, Infinity, "0", "-3", "1,2", true, {}]) {
      expect(parseFee(bad)).toBeNull();
    }
  });
  it("formats", () => {
    expect(formatMoney(12000, "INR")).toBe("INR 12,000");
    expect(formatMoney(14000, "INR")).toBe("INR 14,000");
    expect(formatPlain(12000)).toBe("12000");
  });
});

describe("dates", () => {
  it("accepts ISO, DD/MM/YYYY and Excel dates", () => {
    expect(parseDeadline("2026-12-15")).toBe("2026-12-15");
    expect(parseDeadline("15/12/2026")).toBe("2026-12-15");
    expect(parseDeadline("5/1/2027")).toBe("2027-01-05");
    expect(parseDeadline(new Date("2026-12-15T00:00:00Z"))).toBe("2026-12-15");
  });
  it("rejects the rest", () => {
    for (const bad of ["next week", "2026-02-30", "31/02/2026", "12/15/2026", "", "15 Dec 2026", 46371, true]) {
      expect(parseDeadline(bad as never)).toBeNull();
    }
  });
});
