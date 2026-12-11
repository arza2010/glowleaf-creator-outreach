// Front-end end-to-end test: drives a real Chrome through the pages, the way a person (or a browser script) would.
//   E2E_EMAIL=you@gmail.com npm run e2e:ui -- https://your-app.vercel.app
//
// It uploads ONE creator whose email is a +alias of E2E_EMAIL (an inbox you own), so a live-mail app delivers
// and never bounces. Bad-file cases use files that contain no manager address, so no email is sent for them.
// It does not move the shared clock. Screenshots go to .e2e-shots/ (gitignored).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { chromium, type Page } from "playwright-core";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");
const email = process.env.E2E_EMAIL?.trim();
const root = path.resolve(__dirname, "..");
const shots = path.join(root, ".e2e-shots");
fs.mkdirSync(shots, { recursive: true });

if (!email || !/^[^@\s+]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("Set E2E_EMAIL to a plain address of an inbox you own, for example: E2E_EMAIL=you@gmail.com npm run e2e:ui -- <url>");
  process.exit(1);
}
const [local, domain] = email.split("@");

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    failures.push(name);
  }
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `\n        ${detail}` : ""}`);
}
const section = (t: string) => console.log(`\n${t}`);

async function workbook(opts: { breakIt?: boolean }): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(root, "fixtures/rosters/valid/01_official_sample.xlsx"));
  const col = (ws: ExcelJS.Worksheet, header: string) => {
    let c = 0;
    ws.getRow(1).eachCell((cell, n) => {
      if (String(cell.value ?? "").trim().toLowerCase() === header) c = n;
    });
    return c;
  };
  const creators = wb.worksheets.find((w) => w.name.trim().toLowerCase() === "creators")!;
  const invitations = wb.worksheets.find((w) => w.name.trim().toLowerCase() === "invitations")!;
  creators.getRow(2).getCell(col(creators, "email")).value = `${local}+ui${Date.now() % 100000}@${domain}`;
  invitations.getRow(2).getCell(col(invitations, "manager_email")).value = `${local}+mgr@${domain}`;
  if (opts.breakIt) {
    invitations.getRow(2).getCell(col(invitations, "manager_email")).value = null; // no one to notify, so nothing is emailed
    invitations.getRow(2).getCell(col(invitations, "creator_id")).value = "C999"; // not on the creators sheet
  }
  const file = path.join(os.tmpdir(), `glowleaf-e2e-${opts.breakIt ? "bad" : "good"}-${Date.now()}.xlsx`);
  await wb.xlsx.writeFile(file);
  return file;
}

async function upload(page: Page, file: { name: string; mimeType: string; buffer: Buffer } | string) {
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.setInputFiles('input[type="file"]', file);
  await page.getByRole("button", { name: /upload and start outreach/i }).click();
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

(async () => {
  console.log(`Front-end test against ${base}`);
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(45_000);

  const consoleErrors: string[] = [];
  const badResponses: string[] = [];
  // A 4xx on purpose (bad file, unknown run) makes Chrome log "Failed to load resource"; that is the test working, not a bug.
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource: .*status of 4\d\d/.test(m.text()) && consoleErrors.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 160)}`));
  page.on("response", (r) => {
    const s = r.status();
    if (s >= 500) badResponses.push(`${s} ${r.url().replace(base, "")}`);
  });

  try {
    section("Home page");
    const res = await page.goto(`${base}/`, { waitUntil: "networkidle" });
    check("opens with 200", res?.status() === 200, `status ${res?.status()}`);
    check("no login wall (no password field, no sign-in text)", (await page.locator('input[type="password"]').count()) === 0 && !/sign in|log in/i.test(await page.locator("main").innerText()));
    check("upload area is on the page", (await page.locator('input[type="file"]').count()) === 1);
    check('"How it works" is explained', await page.getByRole("heading", { name: /how it works/i }).isVisible());
    check("header has a Dashboard link", await page.getByRole("link", { name: "Dashboard" }).first().isVisible());
    await page.screenshot({ path: path.join(shots, "1-home.png") });

    section("Bad files (nothing may be sent)");
    await upload(page, { name: "roster.json", mimeType: "application/json", buffer: Buffer.from('{"creators":[]}') });
    await page.locator(".alert.bad").first().waitFor();
    check("a file that is not a roster (JSON) is turned away with a clear message", /roster|excel|\.xlsx|csv/i.test(await page.locator(".alert.bad").first().innerText()));
    check("and the page stays on the upload form", new URL(page.url()).pathname === "/");

    // A CSV with columns missing is read as a CSV and rejected with every problem; nobody is emailed (no manager column).
    await upload(page, { name: "roster.csv", mimeType: "text/csv", buffer: Buffer.from("invite_id,creator_id,name,email\nINV-001,C1,Riya,riya@example.com\n") });
    await page.locator(".alert.bad").first().waitFor();
    const csvAlert = await page.locator(".alert.bad").first().innerText();
    check("a CSV with missing columns is rejected, in CSV words, nothing sent", /nothing was sent/i.test(csvAlert) && /CSV/.test(csvAlert) && !/sheet/i.test(csvAlert), csvAlert.slice(0, 160));

    const badFile = await workbook({ breakIt: true });
    await upload(page, badFile);
    await page.locator(".alert.bad").first().waitFor();
    const alertText = await page.locator(".alert.bad").first().innerText();
    const problems = await page.locator('.alert.bad ul.errors li').count();
    check("a broken roster is rejected and says nothing was sent", /nothing was sent/i.test(alertText), alertText.slice(0, 120));
    check("every problem is listed at once (at least 2)", problems >= 2, `${problems} listed`);
    await page.screenshot({ path: path.join(shots, "2-rejected.png") });

    section("A good roster (one creator)");
    const goodFile = await workbook({});
    await upload(page, goodFile);
    await page.locator('[role="status"]').filter({ hasText: /outreach started/i }).waitFor({ timeout: 90_000 });
    check("success message shows the offers sent", /1 of 1 offers sent/i.test(await page.locator('[role="status"]').filter({ hasText: /outreach started/i }).innerText()));
    await page.waitForURL(/\/runs\/run_[a-z0-9]+$/, { timeout: 30_000 });
    const runId = page.url().split("/").pop()!;
    check("redirected to the run page by itself", /^run_/.test(runId), page.url());

    section("Run page");
    await page.getByRole("heading", { name: /run /i }).first().waitFor();
    check("heading shows the run id", (await page.getByRole("heading", { name: /run /i }).first().innerText()).includes(runId));
    const tile = async (label: string) => {
      const t = page.locator(".stat", { hasText: new RegExp(`^\\s*\\d+\\s*${label}`, "i") }).first();
      return Number((await t.locator(".n").innerText()).trim());
    };
    check("Activity: 1 email sent to creators", (await tile("Emails sent to creators")) === 1);
    check("Activity: 0 replies yet", (await tile("Replies received")) === 0);
    check("the creator is in the In flight column", (await page.locator(".col", { hasText: /in flight/i }).locator("#card-INV-001").count()) === 1);
    check('the page explains "who sees what"', await page.getByRole("heading", { name: /the creator sees/i }).isVisible());
    await page.screenshot({ path: path.join(shots, "3-run-open.png"), fullPage: true });

    section("A reply arrives");
    const hasConsole = (await page.locator("#reply").count()) > 0;
    check("the test console is available", hasConsole);
    if (hasConsole) {
      await page.locator("#reply").fill("Yes, happy to do it. Thanks!");
      await page.getByRole("button", { name: /send reply/i }).click();
      await page.locator(".col", { hasText: /confirmed/i }).locator("#card-INV-001").waitFor({ timeout: 90_000 });
      check("the card moves to Confirmed", true);
      await page.waitForFunction(() => /INV-001 \| CONFIRMED \| 10000/.test(document.body.innerText), undefined, { timeout: 90_000 });
      check("the final summary line appears: INV-001 | CONFIRMED | 10000", true);
      check("the summary subject is shown exactly", (await page.locator(".summary-card").innerText()).includes("Creator outreach summary"));
      // The numbers count up when the page refreshes, so wait for the settled value instead of reading mid-animation.
      const settles = (label: string, n: number) =>
        page
          .waitForFunction(([l, v]) => [...document.querySelectorAll(".stat")].some((el) => new RegExp(`^\\s*${v}\\s*${l}`, "i").test((el as HTMLElement).innerText)), [label, n] as const, { timeout: 20_000 })
          .then(() => true, () => false);
      check("Activity: 1 reply received", await settles("Replies received", 1));
      check("Activity: 2 emails sent to creators (offer + confirmation)", await settles("Emails sent to creators", 2));
      check("the run is marked complete", await page.getByText("complete", { exact: true }).first().isVisible());
      await page.screenshot({ path: path.join(shots, "4-run-complete.png"), fullPage: true });
    }

    section("Conversation page");
    await page.locator("#card-INV-001").click();
    await page.waitForURL(/\/runs\/run_[a-z0-9]+\/INV-001$/);
    check("clicking the creator opens the conversation", true);
    const thread = await page.locator(".thread").innerText();
    check("it shows our invitation", /\[INV-001\] Collaboration invite/.test(thread));
    check("it shows the creator's reply", /happy to do it/i.test(thread));
    check("it shows the confirmation we sent", /\[INV-001\] Confirmed/.test(thread));
    check('it says what happens next', await page.getByText(/what happens next/i).isVisible());
    await page.screenshot({ path: path.join(shots, "5-conversation.png"), fullPage: true });

    section("Navigation");
    await page.getByRole("link", { name: "Dashboard" }).first().click();
    await page.waitForURL(/\/runs$/);
    check("Dashboard lists the run we just made", await page.getByRole("link", { name: runId }).first().isVisible());
    await page.getByRole("link", { name: runId }).first().click();
    await page.waitForURL(new RegExp(`/runs/${runId}$`));
    check("and opens it", true);
    const missing = await page.goto(`${base}/runs/run_doesnotexist`, { waitUntil: "domcontentloaded" });
    check("an unknown run shows a page, not a crash", missing?.status() === 404 && !/stack|at .*\(.*:\d+:\d+\)/i.test(await page.locator("body").innerText()));
    const docs = await page.goto(`${base}/docs`, { waitUntil: "domcontentloaded" });
    check("API docs open", docs?.status() === 200);

    section("On a phone (375 px wide)");
    await page.setViewportSize({ width: 375, height: 812 });
    for (const p of ["/", "/runs", `/runs/${runId}`, `/runs/${runId}/INV-001`]) {
      await page.goto(`${base}${p}`, { waitUntil: "networkidle" });
      const extra = await overflow(page);
      check(`${p === "/" ? "home" : p.replace(runId, "<run>")} has no sideways scrolling`, extra <= 1, `${extra}px too wide`);
    }
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(shots, "6-phone-home.png") });

    section("Browser health");
    check("no server errors (5xx) during the whole run", badResponses.length === 0, badResponses.slice(0, 3).join(", "));
    check("no JavaScript errors in the console", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
  } catch (e) {
    check("the script ran to the end", false, String(e).split("\n")[0]);
    await page.screenshot({ path: path.join(shots, "failure.png"), fullPage: true }).catch(() => undefined);
  } finally {
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failed} failed${failed ? `\nFailed: ${failures.join("; ")}` : ""}\nScreenshots: ${path.relative(root, shots)}/`);
  process.exit(failed ? 1 : 0);
})();
