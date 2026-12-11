import { describe, expect, it } from "vitest";
import { describeForCsv, looksLikeCsv, parseUpload } from "@/core/roster-csv";
import { validateRoster } from "@/core/validate";
import { FIXED_TODAY, readRoster } from "../helpers/fixtures";

const enc = (s: string) => new TextEncoder().encode(s);
const H = "invite_id,creator_id,name,email,niche,standard_fee,max_fee,campaign,deliverables,post_deadline,manager_email";
const R1 = "INV-001,C001,Riya Kapoor,riya@example.com,Skincare,10000,14000,Glow Serum Launch,1 Reel and 2 Stories,2026-12-15,manager@example.com";
const R2 = "INV-002,C002,Aanya Iyer,aanya@example.com,Skincare,8000,11000,Glow Serum Launch,2 Stories,2026-12-15,manager@example.com";

async function check(csv: string | Uint8Array) {
  const raw = await parseUpload(typeof csv === "string" ? enc(csv) : csv);
  const v = validateRoster(raw, FIXED_TODAY);
  return raw.source === "csv" ? { ...v, errors: describeForCsv(v.errors), warnings: describeForCsv(v.warnings) } : v;
}

describe("a valid CSV roster", () => {
  it("becomes the same roster an Excel file gives: creators and invitations", async () => {
    const v = await check(`${H}\n${R1}\n${R2}\n`);
    expect(v.errors).toEqual([]);
    expect(v.roster?.invitations.map((i) => i.invite_id)).toEqual(["INV-001", "INV-002"]);
    expect(v.roster?.creators.map((c) => [c.creator_id, c.email, c.standard_fee, c.max_fee])).toEqual([
      ["C001", "riya@example.com", 10000, 14000],
      ["C002", "aanya@example.com", 8000, 11000],
    ]);
    expect(v.roster?.invitations[0]).toMatchObject({ campaign: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", post_deadline: "2026-12-15", manager_email: "manager@example.com" });
  });

  it("reads Windows line endings, a BOM, quoted commas and line breaks, and doubled quotes", async () => {
    const row = 'INV-001,C001,"Kapoor, Riya",riya@example.com,Skincare,"10,000","14,000","Glow ""Serum"" Launch","1 Reel,\n2 Stories",15/12/2026,manager@example.com';
    const v = await check("﻿" + [H, row].join("\r\n") + "\r\n");
    expect(v.errors).toEqual([]);
    expect(v.roster?.creators[0]).toMatchObject({ name: "Kapoor, Riya", standard_fee: 10000, max_fee: 14000 });
    expect(v.roster?.invitations[0]).toMatchObject({ campaign: 'Glow "Serum" Launch', deliverables: "1 Reel,\n2 Stories", post_deadline: "2026-12-15" });
  });

  it("accepts semicolon and tab separated files, and friendly header names", async () => {
    const semi = `${H.replace(/,/g, ";")}\n${R1.replace(/,/g, ";")}`;
    expect((await check(semi)).errors).toEqual([]);
    const tab = `Invite ID\tCreator ID\tCreator Name\tCreator Email\tNiche\tStandard Fee\tMax Fee\tCampaign\tDeliverables\tPost Deadline\tManager Email\n${R1.replace(/,/g, "\t")}`;
    const v = await check(tab);
    expect(v.errors).toEqual([]);
    expect(v.roster?.creators[0].email).toBe("riya@example.com");
  });

  it("falls back to Windows-1252 for an old Excel CSV with accents", async () => {
    const bytes = Uint8Array.from([...enc(`${H}\n`), ...enc("INV-001,C001,Zo"), 0xeb, ...enc(",zoe@example.com,Skincare,10000,14000,Glow,1 Reel,2026-12-15,manager@example.com")]);
    const v = await check(bytes);
    expect(v.errors).toEqual([]);
    expect(v.roster?.creators[0].name).toBe("Zoë");
  });

  it("lets one creator appear on several invitations, and fills a blank from a later row", async () => {
    const row2 = "INV-002,C001,,,,,,Glow Serum Launch,2 Stories,2026-12-15,manager@example.com";
    const v = await check(`${H}\n${R1}\n${row2}\n`);
    expect(v.errors).toEqual([]);
    expect(v.roster?.creators).toHaveLength(1);
    expect(v.roster?.invitations).toHaveLength(2);
  });

  it("skips blank lines and trailing empty rows", async () => {
    const v = await check(`${H}\n\n${R1}\n,,,,,,,,,,\n\n`);
    expect(v.errors).toEqual([]);
    expect(v.roster?.invitations).toHaveLength(1);
  });
});

describe("a bad CSV is judged by the same rules, and nothing is guessed", () => {
  it("reports every problem at once, with CSV row numbers", async () => {
    const bad = [H, R1, "INV-002,C002,Aanya,not-an-email,Skincare,abc,11000,Glow,2 Stories,2026-12-15,", "INV-003,C003,Zoe,zoe@example.com,Skincare,9000,5000,Glow,1 Reel,31/02/2026,manager@example.com"].join("\n");
    const v = await check(bad);
    const codes = v.errors.map((e) => e.code);
    expect(codes).toEqual(expect.arrayContaining(["INVALID_EMAIL", "INVALID_FEE", "MISSING_VALUE", "MAX_BELOW_STANDARD", "INVALID_DATE"]));
    expect(v.roster).toBeNull();
    for (const e of v.errors) {
      expect(e.sheet).toBe("CSV");
      expect(e.message).not.toMatch(/sheet/i);
    }
    expect(v.errors.some((e) => e.row === 3)).toBe(true);
    expect(v.errors.some((e) => e.row === 4)).toBe(true);
  });

  it("names a missing column in CSV words", async () => {
    const v = await check(`invite_id,creator_id,name,email,niche,standard_fee,campaign,deliverables,post_deadline,manager_email\nINV-001,C001,Riya,riya@example.com,Skincare,10000,Glow,1 Reel,2026-12-15,m@example.com\n`);
    const e = v.errors.find((x) => x.code === "MISSING_COLUMN");
    expect(e?.message).toBe('The CSV has no "max_fee" column. Add "max_fee" to the header row (see the CSV template).');
  });

  it("does not guess when one creator has different details on two rows", async () => {
    const clash = "INV-002,C001,Riya Kapoor,someone.else@example.com,Skincare,10000,14000,Glow,2 Stories,2026-12-15,manager@example.com";
    const v = await check(`${H}\n${R1}\n${clash}\n`);
    expect(v.errors.map((e) => e.code)).toEqual(["DUPLICATE_CREATOR_ID"]);
    expect(v.errors[0].message).toContain("CSV rows 2 and 3");
    expect(v.errors[0].message).toContain("someone.else@example.com");
  });

  it("a duplicate invite id and a missing manager are reported", async () => {
    const v = await check(`${H}\n${R1}\n${R1}\n${R2.replace(",manager@example.com", ",")}\n`);
    expect(v.errors.map((e) => e.code)).toEqual(expect.arrayContaining(["DUPLICATE_INVITE_ID", "MISSING_VALUE"]));
  });

  it("a header with no invitations is EMPTY_INVITATIONS", async () => {
    const v = await check(`${H}\n`);
    expect(v.errors.map((e) => e.code)).toContain("EMPTY_INVITATIONS");
    expect(v.errors.find((e) => e.code === "EMPTY_INVITATIONS")?.message).toBe("The CSV has no invitation rows. Add at least one row below the header.");
  });
});

describe("what is NOT a roster", () => {
  it("JSON, a PDF header, plain words and a CSV with no roster columns stay NOT_AN_EXCEL_FILE", async () => {
    for (const body of ['{"creators":[]}', "%PDF-1.4 fake", "hello world", "a,b,c\n1,2,3"]) {
      expect(looksLikeCsv(enc(body)), body).toBe(false);
      const v = await check(body);
      expect(v.errors.map((e) => e.code), body).toContain("NOT_AN_EXCEL_FILE");
    }
  });

  it("binary data is never read as a CSV", () => {
    expect(looksLikeCsv(Uint8Array.from([0x00, 0x01, 0x02, 0x69, 0x6e, 0x76, 0x69, 0x74, 0x65, 0x5f, 0x69, 0x64, 0x2c, 0x78]))).toBe(false);
  });

  it("a real Excel file still goes the Excel way", async () => {
    const raw = await parseUpload(readRoster("valid/01_official_sample.xlsx"));
    expect(raw.source).toBeUndefined();
    expect(validateRoster(raw, FIXED_TODAY).errors).toEqual([]);
  });
});
