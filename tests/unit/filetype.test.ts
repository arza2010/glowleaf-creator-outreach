import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isZipContainer } from "@/core/filetype";
import { ROOT } from "../helpers/fixtures";

describe("isZipContainer", () => {
  it("recognises a real .xlsx by its bytes", () => {
    const real = fs.readFileSync(path.join(ROOT, "fixtures/rosters/valid/01_official_sample.xlsx"));
    expect(isZipContainer(new Uint8Array(real))).toBe(true);
  });
  it("rejects csv, json, pdf, an old .xls header and empty input", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(isZipContainer(enc("creator_id,name\nC1,Riya\n"))).toBe(false);
    expect(isZipContainer(enc('{"creators":[]}'))).toBe(false);
    expect(isZipContainer(enc("%PDF-1.4"))).toBe(false);
    expect(isZipContainer(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe(false);
    expect(isZipContainer(new Uint8Array())).toBe(false);
  });
});
