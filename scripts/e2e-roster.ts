// Front-end end-to-end test with a MULTI-creator roster (.xlsx or .csv), uploaded through the page in real Chrome.
//   npm run e2e:roster -- https://your-app.vercel.app .demo/glowleaf-demo-12.xlsx   (or a .csv)
//
// Use a roster whose creator addresses are +aliases of an inbox you own (npm run demo:roster -- you@gmail.com),
// so a live-mail app delivers and never bounces. It does not move the shared clock.
// Checks: the upload lands on that run's page, every creator has a card, replies of different kinds are handled,
// and EVERY creator's conversation page opens and shows their invitation. Screenshots go to .e2e-shots/.

import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { chromium, type Page } from "playwright-core";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");
const file = path.resolve(process.argv[3] ?? ".demo/glowleaf-demo-12.xlsx");
const root = path.resolve(__dirname, "..");
const shots = path.join(root, ".e2e-shots");
fs.mkdirSync(shots, { recursive: true });
if (!fs.existsSync(file)) {
  console.error(`Roster not found: ${file}`);
  process.exit(1);
}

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

async function inviteIds(): Promise<string[]> {
  if (/\.csv$/i.test(file)) {
    const lines = fs.readFileSync(file, "utf8").replace(/^\ufeff/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
    const col = lines[0].split(",").map((h) => h.trim().toLowerCase()).indexOf("invite_id");
    return lines.slice(1).map((l) => l.split(",")[col].trim());
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === "invitations")!;
  let col = 0;
  ws.getRow(1).eachCell((c, n) => {
    if (String(c.value ?? "").trim().toLowerCase() === "invite_id") col = n;
  });
  const ids: string[] = [];
  ws.eachRow((r, n) => {
    const v = String(r.getCell(col).value ?? "").trim();
    if (n > 1 && v) ids.push(v);
  });
  return ids;
}

const columnOf = (page: Page, title: RegExp, id: string) => page.locator(".col", { hasText: title }).locator(`#card-${id}`);
const tile = async (page: Page, label: string) => Number((await page.locator(".stat", { hasText: new RegExp(`^\\s*\\d+\\s*${label}`, "i") }).first().locator(".n").innerText()).trim());

/** Send one simulated reply through the on-page console and wait until the server has answered it. */
async function reply(page: Page, id: string, text: string) {
  await page.locator("#invite").selectOption(id);
  await page.locator("#reply").fill(text);
  await page.getByRole("button", { name: /send reply/i }).click();
  await page.locator('p.small[role="status"]', { hasText: new RegExp(`^${id}:`) }).waitFor({ timeout: 120_000 });
}

(async () => {
  const ids = await inviteIds();
  console.log(`Front-end roster test against ${base}\nRoster: ${path.relative(root, file)} (${ids.length} invitations)`);
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 1000 } })).newPage();
  page.setDefaultTimeout(60_000);

  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !/^Failed to load resource/.test(m.text()) && consoleErrors.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 160)));
  page.on("response", (r) => {
    if (r.status() >= 500) serverErrors.push(`${r.status()} ${r.url().replace(base, "")}`);
    if (r.status() === 404) consoleErrors.push(`404 for ${r.url().replace(base, "")}`);
  });

  try {
    section("Upload the Excel roster through the page");
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.setInputFiles('input[type="file"]', file);
    check("the file name shows in the drop zone", (await page.locator(".dropzone").innerText()).includes(path.basename(file)));
    await page.getByRole("button", { name: /upload and start outreach/i }).click();
    const ok = page.locator('[role="status"]').filter({ hasText: /outreach started/i });
    await ok.waitFor({ timeout: 120_000 });
    const okText = await ok.innerText();
    check(`success message: ${ids.length} of ${ids.length} offers sent`, new RegExp(`${ids.length} of ${ids.length} offers sent`).test(okText), okText.slice(0, 100));
    await page.waitForURL(/\/runs\/run_[a-z0-9]+$/, { timeout: 30_000 });
    const runId = page.url().split("/").pop()!;
    check("it took you to that run's page by itself", /^run_/.test(runId), page.url());

    section("The run page shows every creator");
    await page.getByRole("heading", { name: /run /i }).first().waitFor();
    check("heading shows this run's id", (await page.getByRole("heading", { name: /run /i }).first().innerText()).includes(runId));
    check(`${ids.length} creator cards on the board`, (await page.locator(".board .cr").count()) === ids.length, `${await page.locator(".board .cr").count()} cards`);
    let allInFlight = true;
    for (const id of ids) allInFlight = allInFlight && (await columnOf(page, /in flight/i, id).count()) === 1;
    check("every creator starts in the In flight column", allInFlight);
    check(`progress ring reads 0/${ids.length}`, (await page.locator(".ring .label").first().innerText()).replace(/\s+/g, "").startsWith(`0/${ids.length}`));
    check(`Activity: ${ids.length} emails sent to creators`, (await tile(page, "Emails sent to creators")) === ids.length);
    await page.screenshot({ path: path.join(shots, "r1-run-open.png"), fullPage: true });

    section("Replies of different kinds");
    const [yes, ask, optout, greedy] = ids;
    await reply(page, yes, "Yes, happy to do it. Thanks!");
    await columnOf(page, /confirmed/i, yes).waitFor();
    check(`${yes} says yes: moves to Confirmed`, true);
    await reply(page, ask, "Would you want exclusivity for 3 months? That would change my fee.");
    await columnOf(page, /escalated/i, ask).waitFor();
    check(`${ask} asks for exclusivity: Escalated to the manager`, true);
    check('a "Needs the manager" box appears with a link to that conversation', await page.locator(".alert.warn", { hasText: new RegExp(`Needs the manager.*${ask}`, "s") }).isVisible());
    await reply(page, optout, "Please stop emailing me. Remove me from your list.");
    await reply(page, greedy, "I would need 9,999,999 for this, my audience is huge.");
    check(`${greedy} asks far above the maximum: never Confirmed`, (await columnOf(page, /confirmed/i, greedy).count()) === 0);

    await page.reload({ waitUntil: "networkidle" });
    check(`${optout} opts out: leaves In flight`, (await columnOf(page, /in flight/i, optout).count()) === 0);
    check("Activity: 4 replies received", (await tile(page, "Replies received")) === 4);
    check("the progress ring moved", !(await page.locator(".ring .label").first().innerText()).replace(/\s+/g, "").startsWith(`0/${ids.length}`));
    check("the confirmed count went up", (await tile(page, "Confirmed")) >= 1);
    check("the escalated count went up", (await tile(page, "Escalated")) >= 1);
    await page.screenshot({ path: path.join(shots, "r2-run-replies.png"), fullPage: true });

    section("Every creator's conversation opens");
    const replied = new Set([yes, ask, optout, greedy]);
    let opened = 0;
    let haveInvite = 0;
    let haveReply = 0;
    const bad: string[] = [];
    for (const id of ids) {
      await page.goto(`${base}/runs/${runId}`, { waitUntil: "domcontentloaded" });
      await page.locator(`#card-${id}`).click();
      await page.waitForURL(new RegExp(`/runs/${runId}/${id}$`));
      await page.locator(".thread").waitFor();
      const thread = await page.locator(".thread").innerText();
      opened++;
      if (new RegExp(`\\[${id}\\] Collaboration invite`).test(thread)) haveInvite++;
      else bad.push(`${id}: no invitation`);
      if (replied.has(id)) {
        if (/creator reply/i.test(thread)) haveReply++;
        else bad.push(`${id}: reply missing`);
      }
    }
    check(`all ${ids.length} conversation pages open from the cards`, opened === ids.length);
    check("every one shows our invitation email", haveInvite === ids.length, bad.join("; "));
    check("the four who replied show their reply in the thread", haveReply === replied.size, bad.join("; "));
    await page.goto(`${base}/runs/${runId}/${ask}`, { waitUntil: "networkidle" });
    const escThread = await page.locator(".thread").innerText();
    check("the escalated thread shows the email to the manager", /ESCALATION \[/.test(escThread));
    await page.screenshot({ path: path.join(shots, "r3-conversation-escalated.png"), fullPage: true });

    section("Back on the dashboard");
    await page.goto(`${base}/runs`, { waitUntil: "networkidle" });
    check("the run is listed with an escalated badge", await page.locator("tr", { hasText: runId }).locator(".badge.ESCALATED").isVisible());
    await page.locator("tr", { hasText: runId }).getByRole("link", { name: runId }).click();
    await page.waitForURL(new RegExp(`/runs/${runId}$`));
    check("and it opens the same run", true);

    section("Browser health");
    check("no server errors (5xx)", serverErrors.length === 0, serverErrors.slice(0, 3).join(", "));
    check("no JavaScript errors in the console", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
  } catch (e) {
    check("the script ran to the end", false, String(e).split("\n")[0]);
    await page.screenshot({ path: path.join(shots, "r-failure.png"), fullPage: true }).catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed${failed ? `\nFailed: ${failures.join("; ")}` : ""}\nScreenshots: ${path.relative(root, shots)}/`);
  process.exit(failed ? 1 : 0);
})();
