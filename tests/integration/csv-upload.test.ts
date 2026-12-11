// A CSV roster goes through the same route, the same validator and the same run as an Excel one.
import { beforeEach, describe, expect, it } from "vitest";
import { makeHarness, summaryEmails, type Harness } from "../helpers/harness";
import type { Run } from "@/core/types";

let h: Harness;
beforeEach(() => {
  h = makeHarness();
});

const H = "invite_id,creator_id,name,email,niche,standard_fee,max_fee,campaign,deliverables,post_deadline,manager_email";
const row = (n: number) => `INV-00${n},C00${n},Creator ${n},c${n}@example.com,Skincare,10000,14000,Glow Serum Launch,1 Reel and 2 Stories,2026-12-15,manager@example.com`;
const csv = (rows: string[]) => new TextEncoder().encode([H, ...rows].join("\r\n") + "\r\n");
const form = (bytes: Uint8Array, name: string, type: string) => {
  const f = new FormData();
  f.append("file", new Blob([bytes as BlobPart], { type }), name);
  return new Request("http://localhost/api/upload", { method: "POST", body: f });
};

describe("uploading a CSV", () => {
  it("a valid CSV starts a run and emails every creator, like Excel", async () => {
    const r = await h.call(h.routes.uploadPOST, form(csv([row(1), row(2), row(3)]), "roster.csv", "text/csv"));
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: "started", invitations: 3, emails_sent: 3 });
    const mail = await h.mail();
    expect(mail.map((m) => m.to).sort()).toEqual(["c1@example.com", "c2@example.com", "c3@example.com"]);
    expect(mail.every((m) => m.subject.startsWith("[INV-00"))).toBe(true);
  });

  it("works with every way a CSV is labelled: raw text/csv, Windows' ms-excel, plain text, no label", async () => {
    for (const ct of ["text/csv", "application/vnd.ms-excel", "text/plain", "application/octet-stream", null]) {
      const r = await h.uploadRaw(csv([row(1)]), ct);
      expect(r.status, String(ct)).toBe(200);
      expect(r.json.status).toBe("started");
    }
  });

  it("runs end to end: a reply confirms, and the summary is exactly one line per invitation", async () => {
    const up = await h.call(h.routes.uploadPOST, form(csv([row(1), row(2)]), "roster.csv", "text/csv"));
    const runId = up.json.run_id as string;
    await h.reply({ run_id: runId, invite_id: "INV-001", body: "Yes, 12000 works for me" });
    await h.reply({ run_id: runId, invite_id: "INV-002", body: "Please do not email me again" });
    await h.tick({ run_id: runId });
    const run: Run = await h.run(runId);
    const s = summaryEmails(run);
    expect(s).toHaveLength(1);
    expect(s[0].subject).toBe("Creator outreach summary");
    expect(s[0].body.split("\n")[0]).toBe("INV-001 | CONFIRMED | 12000");
  });

  it("a bad CSV is rejected with every problem in CSV words, and no creator is emailed", async () => {
    const bad = csv([row(1), "INV-002,C002,Aanya,not-an-email,Skincare,abc,11000,Glow,2 Stories,2026-12-15,manager@example.com"]);
    const r = await h.call(h.routes.uploadPOST, form(bad, "roster.csv", "text/csv"));
    expect(r.status).toBe(422);
    expect(r.json).toMatchObject({ status: "rejected", run_id: null, emails_sent: 0 });
    expect(r.json.errors.map((e: { code: string }) => e.code).sort()).toEqual(["INVALID_EMAIL", "INVALID_FEE"]);
    expect(r.json.errors.every((e: { message: string }) => !/sheet/i.test(e.message))).toBe(true);
    const mail = await h.mail();
    expect(mail.every((m) => m.kind === "rejection_notice")).toBe(true);
    expect(mail).toHaveLength(1);
    expect(mail[0].to).toBe("manager@example.com");
  });

  it("a CSV with no manager email notifies nobody and still answers 422", async () => {
    const r = await h.call(h.routes.uploadPOST, form(csv([row(1).replace(",manager@example.com", ",")]), "roster.csv", "text/csv"));
    expect(r.status).toBe(422);
    expect(await h.mail()).toEqual([]);
  });

  it("a CSV that is not a roster, and other file types, are still turned away with a 400", async () => {
    for (const [name, type, body] of [["a.csv", "text/csv", "a,b,c\n1,2,3"], ["a.json", "application/json", '{"creators":[]}'], ["a.pdf", "application/pdf", "%PDF-1.4"], ["a.txt", "text/plain", "hello"]] as const) {
      const r = await h.call(h.routes.uploadPOST, form(new TextEncoder().encode(body), name, type));
      expect(r.status, name).toBe(400);
      expect(r.json.errors[0].code).toBe("NOT_AN_EXCEL_FILE");
    }
    expect(await h.mail()).toEqual([]);
  });

  it("the same CSV sent twice with one Idempotency-Key is one run", async () => {
    const a = await h.uploadRaw(csv([row(1)]), "text/csv", { "idempotency-key": "csv-1" });
    const b = await h.uploadRaw(csv([row(1)]), "text/csv", { "idempotency-key": "csv-1" });
    expect(b.json.run_id).toBe(a.json.run_id);
    expect(await h.mail()).toHaveLength(1);
  });
});
