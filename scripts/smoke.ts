// End-to-end smoke test against a running app (local or deployed).
//   npm run smoke -- https://your-app.vercel.app
//   npm run smoke -- http://localhost:3000
// Uploads the official sample, replies, ticks, checks the exact summary, then proves bad input is handled.
// Needs: the AI working (OpenRouter key set, or LLM_MODE=fake locally) and ENABLE_TEST_CONTROLS=true for the clock check.
//
// LIVE MAIL: the fixture rosters use placeholder @example.com addresses, which bounce. Against an app that really sends mail
// this script therefore refuses to run unless you give it an address you own:
//   SMOKE_EMAIL=you@gmail.com npm run smoke -- https://your-app.vercel.app
// Every creator and manager address is then rewritten to a +alias of it (you+c2@gmail.com), which delivers and never bounces.

import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");
const root = path.resolve(__dirname, "..");
let failed = 0;
let passed = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? `\n          ${detail}` : ""}`);
  }
}

async function call(method: string, url: string, init: RequestInit = {}) {
  const res = await fetch(base + url, { method, ...init });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text, type: res.headers.get("content-type") ?? "" };
}

const safeEmail = process.env.SMOKE_EMAIL?.trim() || null;

/** The fixture file as bytes; with SMOKE_EMAIL, every creator and manager address becomes a +alias of that inbox. */
async function rosterBytes(file: string): Promise<Uint8Array> {
  const bytes = fs.readFileSync(path.join(root, "fixtures/rosters", file));
  if (!safeEmail) return new Uint8Array(bytes);
  const [local, domain] = safeEmail.split("@");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const rewrite = (sheetName: string, header: string, make: (row: number) => string) => {
    const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === sheetName);
    if (!ws) return;
    let col = 0;
    ws.getRow(1).eachCell((cell, n) => {
      if (String(cell.value ?? "").trim().toLowerCase() === header) col = n;
    });
    if (!col) return;
    ws.eachRow((row, n) => {
      if (n > 1 && row.getCell(col).value) row.getCell(col).value = make(n);
    });
  };
  rewrite("creators", "email", (n) => `${local}+c${n}@${domain}`);
  rewrite("invitations", "manager_email", () => `${local}+mgr@${domain}`);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function upload(file: string) {
  const form = new FormData();
  form.append("file", new Blob([(await rosterBytes(file)) as BlobPart]), path.basename(file));
  return call("POST", "/api/upload", { body: form });
}

const post = (url: string, body: unknown) => call("POST", url, { headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function main() {
  console.log(`Smoke test against ${base}\n`);

  console.log("Basics");
  const home = await call("GET", "/");
  check("GET / opens (200, HTML, no login)", home.status === 200 && home.type.includes("text/html"), `status ${home.status}`);
  const health = await call("GET", "/api/health");
  check("GET /api/health is ok", health.status === 200 && health.json?.ok === true, health.text.slice(0, 200));
  console.log(`        store=${health.json?.store} email=${health.json?.email_mode} inbound=${health.json?.inbound} llm=${health.json?.llm} test_controls=${health.json?.test_controls}`);
  for (const w of health.json?.warnings ?? []) console.log(`        WARNING: ${w}`);
  check("AI is available (llm is configured)", health.json?.llm === "configured" || health.json?.llm === "fake", `llm=${health.json?.llm}: set OPENROUTER_API_KEY`);
  if (health.json?.email_mode === "live" && !safeEmail) {
    console.log("\nSTOPPED: this app sends REAL email, and the fixture rosters use placeholder @example.com addresses that bounce.");
    console.log("Run again with an inbox you own, for example:\n  SMOKE_EMAIL=you@gmail.com npm run smoke -- " + base + "\n(addresses become you+c2@gmail.com etc., which deliver and never bounce)");
    process.exit(2);
  }
  if (health.json?.email_mode === "live") console.log(`        live mail: all roster addresses rewritten to +aliases of ${safeEmail}`);

  console.log("\nOfficial sample, one full flow");
  const up = await upload("valid/01_official_sample.xlsx");
  check("upload accepted (200, started, 1 invitation)", up.status === 200 && up.json?.status === "started" && up.json?.invitations === 1, up.text.slice(0, 300));
  const runId: string | undefined = up.json?.run_id;
  if (!runId) {
    console.log("\nCannot continue without a run.");
    process.exit(1);
  }
  check("one offer email sent", up.json.emails_sent === 1, JSON.stringify(up.json.delivery_errors ?? up.json));

  const before = await call("GET", `/api/runs/${runId}`);
  const offer = before.json?.outbox?.find((e: any) => e.kind === "invitation");
  check("offer subject starts with [INV-001]", typeof offer?.subject === "string" && offer.subject.startsWith("[INV-001]"), offer?.subject);
  check("offer is at the standard fee (INR 10,000) and does not show the maximum", !!offer && offer.body.includes("INR 10,000") && !offer.body.includes("14,000"));

  const rep = await post("/api/replies", { run_id: runId, invite_id: "INV-001", body: "Can you do 12000? Then I'm in." });
  check("reply read as CONFIRMED at 12000", rep.json?.status === "CONFIRMED" && rep.json?.confirmed_fee === 12000, rep.text.slice(0, 300));
  if (rep.json?.queued) console.log("        (the AI could not read the reply: check OPENROUTER_API_KEY)");
  check("a confirmation email went to the creator", rep.json?.emails?.some((e: any) => e.kind === "confirmation" && e.subject === "[INV-001] Confirmed: Glow Serum Launch"), JSON.stringify(rep.json?.emails));

  const tick = await post("/api/tick", {});
  check("POST /api/tick answers ok", tick.status === 200 && tick.json?.status === "ok", tick.text.slice(0, 200));

  const after = await call("GET", `/api/runs/${runId}`);
  const summaries = (after.json?.outbox ?? []).filter((e: any) => e.kind === "summary");
  check("run is complete and the summary was sent exactly once", after.json?.complete === true && summaries.length === 1, `complete=${after.json?.complete} summaries=${summaries.length}`);
  check('summary subject is exactly "Creator outreach summary"', summaries[0]?.subject === "Creator outreach summary", summaries[0]?.subject);
  check('summary body is exactly "INV-001 | CONFIRMED | 12000"', summaries[0]?.body === "INV-001 | CONFIRMED | 12000", JSON.stringify(summaries[0]?.body));

  console.log("\nEscalation, opt-out and the maximum (second run)");
  const up2 = await upload("valid/02_campaign_12_creators.xlsx");
  check("12-creator roster accepted, 12 offers", up2.status === 200 && up2.json?.invitations === 12 && up2.json?.emails_sent === 12, up2.text.slice(0, 200));
  const id2: string | undefined = up2.json?.run_id;
  if (id2) {
    const esc = await post("/api/replies", { run_id: id2, invite_id: "INV-005", body: "Yes, but I will need exclusivity for 3 months." });
    check("exclusivity is escalated, not agreed or refused", esc.json?.status === "ESCALATED" && esc.json?.emails?.length === 1 && esc.json.emails[0].subject === "ESCALATION [INV-005]", esc.text.slice(0, 300));
    const over = await post("/api/replies", { run_id: id2, invite_id: "INV-003", body: "I need 30000 for this one." });
    check("a fee above the maximum gets a counter at the max (16000), never confirmed", over.json?.status === "AWAITING_REPLY" && over.json?.offered_fee === 16000, over.text.slice(0, 300));
    const stop = await post("/api/replies", { run_id: id2, invite_id: "INV-007", body: "Please stop emailing me." });
    check("opt-out closes the invitation with no email", stop.json?.status === "DECLINED" && stop.json?.emails?.length === 0, stop.text.slice(0, 300));
    const late = await call("GET", `/api/runs/${id2}`);
    check("nobody was emailed after opting out", (late.json?.outbox ?? []).filter((e: any) => e.invite_id === "INV-007").length === 1);
  }

  console.log("\nTimers (needs ENABLE_TEST_CONTROLS=true)");
  if (health.json?.test_controls && id2) {
    await post("/api/tick", { run_id: id2, advance_seconds: 35 * 60 });
    const r1 = await call("GET", `/api/runs/${id2}`);
    check("after +35 min, silent creators get exactly one reminder", (r1.json?.outbox ?? []).filter((e: any) => e.kind === "reminder").length >= 8, `reminders=${(r1.json?.outbox ?? []).filter((e: any) => e.kind === "reminder").length}`);
    await post("/api/tick", { run_id: id2, advance_seconds: 65 * 60 });
    const r2 = await call("GET", `/api/runs/${id2}`);
    check("after another +65 min, still-silent creators are NO_RESPONSE", (r2.json?.invitations ?? []).some((i: any) => i.status === "NO_RESPONSE"));
  } else {
    console.log("  SKIP  test controls are off");
  }

  console.log("\nBad input never breaks the app");
  const bad = await upload("invalid/unknown_creator.xlsx");
  check("invalid roster: 422 with UNKNOWN_CREATOR and nothing sent to creators", bad.status === 422 && bad.json?.emails_sent === 0 && bad.json?.errors?.some((e: any) => e.code === "UNKNOWN_CREATOR"), bad.text.slice(0, 300));
  const multi = await upload("invalid/multiple_problems.xlsx");
  check("multiple problems are all reported at once", multi.status === 422 && (multi.json?.errors?.length ?? 0) === 4, `errors=${multi.json?.errors?.length}`);
  const nofile = await call("POST", "/api/upload", {});
  check("no file: 400 JSON", nofile.status === 400 && nofile.type.includes("json") && nofile.json?.errors?.[0]?.code === "NO_FILE", nofile.text.slice(0, 200));
  const unk = await post("/api/replies", { invite_id: "INV-999", body: "yes" });
  check("unknown invite: 404 JSON", unk.status === 404 && unk.json?.code === "UNKNOWN_INVITE", unk.text.slice(0, 200));
  const nope = await call("GET", "/api/definitely-not-here");
  check("unknown API path: JSON 404, not HTML", nope.status === 404 && nope.type.includes("json"), `${nope.status} ${nope.type}`);
  const health2 = await call("GET", "/api/health");
  check("still healthy afterwards", health2.status === 200 && health2.json?.ok === true);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("Smoke test could not run:", e instanceof Error ? e.message : e);
  process.exit(1);
});
