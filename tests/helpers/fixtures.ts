import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(__dirname, "../..");
export const rosterPath = (rel: string) => path.join(ROOT, "fixtures/rosters", rel);
export const readRoster = (rel: string): Uint8Array => new Uint8Array(fs.readFileSync(rosterPath(rel)));

export interface ExpectedRoster {
  valid: boolean;
  error_codes: string[];
  warning_codes?: string[];
  invitations?: number;
  note?: string;
}
export const expectedRosters: Record<string, ExpectedRoster> = JSON.parse(
  fs.readFileSync(rosterPath("expected.json"), "utf8"),
);

/** Fixed test "today": the fixtures use the deadline 2026-12-15 (see fixtures/README.md). */
export const FIXED_TODAY = "2026-12-01";
export const FIXED_NOW = new Date("2026-12-01T09:00:00.000Z");
