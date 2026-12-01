// Records the demo as a SILENT screen video, driving a real browser through the whole story.
//   1. start the app in a SAFE mode (see npm run demo:video): memory store, email outbox only, real AI
//   2. npm run demo:video        -> .demo/video/silent.mp4 + cues.json + record.html (the teleprompter)
// It refuses to run against an app that sends real email.

import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { chromium, type Locator, type Page } from "playwright-core";
import { minSeconds, segmentText, segments, wordCount } from "./script";

const BASE = (process.env.DEMO_BASE ?? "http://localhost:3700").replace(/\/+$/, "");
const LIVE = "https://glowleaf-creator-outreach-livid.vercel.app";
const GITHUB = "https://github.com/arza2010/glowleaf-creator-outreach";
const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, ".demo/video");
const FRAMES = path.join(OUT, "frames");
const W = 1280;
const H = 720;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const roster = (rel: string) => path.join(ROOT, "fixtures/rosters", rel);

// ---------- on-screen helpers injected into every page ----------
const OVERLAY = `(() => {
  const css = \`
    .bg-grid, .grad, .badge { animation: none !important; }
    #__cap { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 2147483647; background: rgba(2,4,11,.9);
      border: 1px solid #00f0ff; color: #fff; font: 700 19px/1.25 system-ui, sans-serif; padding: 9px 20px; border-radius: 12px;
      box-shadow: 0 0 28px rgba(0,240,255,.45); text-align: center; max-width: 92vw; pointer-events: none; }
    #__cap small { display: block; color: #8a93b8; font: 600 11px ui-monospace, monospace; letter-spacing: 2px; margin-bottom: 2px; }
    #__cur { position: fixed; z-index: 2147483647; width: 22px; height: 22px; border-radius: 50%; border: 2px solid #ff2bd6;
      background: rgba(255,43,214,.22); box-shadow: 0 0 14px #ff2bd6; pointer-events: none; transform: translate(-50%,-50%); left: -60px; top: -60px; }
    #__cur.down { transform: translate(-50%,-50%) scale(.65); background: rgba(255,43,214,.75); }\`;
  const boot = () => {
    if (document.getElementById('__cap')) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const cap = document.createElement('div'); cap.id = '__cap'; cap.style.display = 'none'; document.body.appendChild(cap);
    const cur = document.createElement('div'); cur.id = '__cur'; document.body.appendChild(cur);
    window.addEventListener('mousemove', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; }, true);
    window.addEventListener('mousedown', () => cur.classList.add('down'), true);
    window.addEventListener('mouseup', () => cur.classList.remove('down'), true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.__setCaption = (step, text) => { boot(); const c = document.getElementById('__cap'); c.innerHTML = '<small>' + step + '</small>' + text; c.style.display = 'block'; };
})();`;

let page: Page;

async function setCaption(step: string, text: string) {
  await page.evaluate(([s, t]) => (window as unknown as { __setCaption: (a: string, b: string) => void }).__setCaption(s, t), [step, text]);
}
async function glide(x: number, y: number) {
  await page.mouse.move(x, y, { steps: 22 });
}
/** Scroll an element into view directly in the page (Playwright's own version waits for the element to stop moving, which can stall on a page that refreshes itself). */
async function reveal(loc: Locator) {
  await loc.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }), undefined, { timeout: 15_000 });
  await sleep(150);
}
async function moveTo(loc: Locator) {
  await reveal(loc);
  const b = await loc.boundingBox();
  if (b) await glide(b.x + b.width / 2, b.y + b.height / 2);
}
async function click(loc: Locator) {
  await moveTo(loc);
  await sleep(180);
  await page.mouse.down();
  await sleep(80);
  await page.mouse.up();
  await sleep(180);
}
async function typeInto(loc: Locator, text: string) {
  await click(loc);
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(text, { delay: 24 });
  await sleep(350);
}
async function smoothScroll(top: number) {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), top);
  await sleep(900);
}
async function scrollToEl(selector: string, block: "start" | "center" = "center") {
  await page.evaluate(([s, b]) => document.querySelector(s as string)?.scrollIntoView({ behavior: "smooth", block: b as ScrollLogicalPosition }), [selector, block]);
  await sleep(900);
}
async function flash(id: string) {
  await page.evaluate((i) => {
    const el = document.getElementById(i);
    if (!el) return;
    el.style.outline = "2px solid #ff2bd6";
    el.style.boxShadow = "0 0 32px #ff2bd6";
    setTimeout(() => {
      el.style.outline = "";
      el.style.boxShadow = "";
    }, 2200);
  }, id);
}

// ---------- the roster, drawn like a spreadsheet ----------
async function templateHtml(): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(roster("valid/02_campaign_12_creators.xlsx"));
  const sheet = (name: string, hot: string[]) => {
    const ws = wb.getWorksheet(name)!;
    const rows: string[][] = [];
    ws.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ""))));
    const head = rows[0];
    const th = head.map((h) => `<th class="${hot.includes(h) ? "hot" : ""}">${h}</th>`).join("");
    const body = rows.slice(1).map((r, i) => `<tr><td class="n">${i + 2}</td>${r.map((c, j) => `<td class="${hot.includes(head[j]) ? "hot" : ""}">${c}</td>`).join("")}</tr>`).join("");
    return `<table><tr><th class="n"></th>${th}</tr>${body}</table>`;
  };
  return `<!doctype html><meta charset="utf-8"><title>Roster</title><style>
  body{margin:0;background:#f3f3f3;font:14px/1.3 Calibri,Arial,sans-serif;color:#222}
  .bar{background:#217346;color:#fff;padding:8px 16px;font-weight:700;letter-spacing:.3px}
  .wrap{padding:14px 16px 90px}
  table{border-collapse:collapse;background:#fff;width:100%}
  th{background:#e8f0e8;border:1px solid #c6c6c6;padding:6px 10px;text-align:left;font-weight:700}
  td{border:1px solid #d4d4d4;padding:5px 10px}
  td.n,th.n{background:#efefef;color:#777;width:34px;text-align:center}
  .hot{background:#fff3b0!important;outline:2px solid #f5b700;outline-offset:-2px}
  .tabs{position:fixed;left:0;right:0;bottom:0;background:#e6e6e6;border-top:1px solid #bbb;display:flex;gap:2px;padding:6px 12px 6px}
  .tab{padding:7px 22px;background:#d9d9d9;border:1px solid #bbb;border-bottom:0;border-radius:6px 6px 0 0;cursor:pointer;font-weight:600}
  .tab.on{background:#fff;color:#217346;border-bottom:3px solid #217346}
  #inv{display:none}
  </style>
  <div class="bar">Glowleaf_roster.xlsx &nbsp;·&nbsp; the only file the manager provides</div>
  <div class="wrap"><div id="cre">${sheet("Creators", ["standard_fee", "max_fee"])}</div><div id="inv">${sheet("Invitations", ["manager_email", "post_deadline"])}</div></div>
  <div class="tabs"><div class="tab on" id="t1" onclick="show(1)">Creators</div><div class="tab" id="t2" onclick="show(2)">Invitations</div></div>
  <script>function show(n){document.getElementById('cre').style.display=n==1?'block':'none';document.getElementById('inv').style.display=n==2?'block':'none';
  document.getElementById('t1').className='tab'+(n==1?' on':'');document.getElementById('t2').className='tab'+(n==2?' on':'');}</script>`;
}

// ---------- recording ----------
interface FrameRec { f: string; t: number }
const frames: FrameRec[] = [];
let t0 = 0;
const now = () => (Date.now() - t0) / 1000;

async function main() {
  // Safety: never record against an app that really sends email.
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
  if (!health?.ok) throw new Error(`The app is not reachable at ${BASE}. Start it first (npm run demo:video does this for you).`);
  if (health.email_mode !== "outbox" || health.store !== "memory") {
    throw new Error(`Refusing to record: the app at ${BASE} has email_mode=${health.email_mode} store=${health.store}. The demo must run in the safe mode (outbox, memory).`);
  }
  console.log(`App OK: store=${health.store} email=${health.email_mode} ai=${health.llm}`);
  if (health.llm !== "configured" && health.llm !== "fake") console.log("WARNING: the AI is not configured; replies will queue.");

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(FRAMES, { recursive: true });

  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await context.addInitScript(OVERLAY);
  page = await context.newPage();
  page.setDefaultTimeout(40_000);
  const tpl = await templateHtml();
  await page.route("**/__roster", (route) => route.fulfill({ contentType: "text/html", body: tpl }));

  // frame capture
  const cdp = await context.newCDPSession(page);
  let n = 0;
  cdp.on("Page.screencastFrame", (ev: { data: string; sessionId: number }) => {
    const t = Date.now();
    if (!t0) t0 = t;
    const name = `f${String(n++).padStart(6, "0")}.jpg`;
    fs.writeFileSync(path.join(FRAMES, name), Buffer.from(ev.data, "base64"));
    frames.push({ f: name, t: (t - t0) / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: ev.sessionId }).catch(() => undefined);
  });
  await page.goto(`${BASE}/`);
  await page.waitForSelector("h1");
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 72, maxWidth: W, maxHeight: H, everyNthFrame: 5 });
  while (!t0) {
    await page.evaluate(() => (document.body.dataset.tick = String(Date.now())));
    await sleep(100);
  }

  const cues: { id: string; title: string; start: number; end: number; text: string; lines: { text: string; start: number }[] }[] = [];
  let marks: number[] = [];
  let starts: (number | undefined)[] = [];
  let cur: (typeof segments)[number] = segments[0];
  const lineSeconds = (text: string) => wordCount(text) / 2.2 + 0.4; // time a line needs at a calm speaking pace
  /**
   * An on-screen moment that triggers a narration line. Before it happens, wait until the previous line has had enough time,
   * so the person speaking is never rushed by the picture.
   */
  const mark = async () => {
    const idx = marks.length;
    const k = cur.lines.findIndex((l, j) => j > 0 && l.mark === idx);
    if (k > 0) {
      const delay = cur.lines[k].delay ?? 0;
      const prevStart = starts[k - 1] ?? 0;
      const wait = prevStart + lineSeconds(cur.lines[k - 1].text) - (now() + delay);
      if (wait > 0) await sleep(wait * 1000);
      starts[k] = Math.max(now() + delay, prevStart + 1);
    }
    marks.push(now());
  };
  const total = segments.length;
  const seg = async (i: number, fn: () => Promise<void>) => {
    const s = segments[i];
    await setCaption(`${i + 1} / ${total}`, s.title).catch(() => undefined);
    marks = [];
    cur = s;
    const start = now();
    starts = s.lines.map((l, k) => (k === 0 ? start : l.mark === undefined ? start + (l.delay ?? 0) : undefined));
    await fn();
    // The segment lasts until the LAST line has been spoken, and at least as long as all the words need.
    const lastK = s.lines.length - 1;
    const lastStart = starts[lastK] ?? now();
    const need = Math.max(minSeconds(s) - (now() - start), lastStart + lineSeconds(s.lines[lastK].text) - now());
    if (need > 0) await sleep(need * 1000);
    const end = now();
    const lines = s.lines.map((l, k) => ({ text: l.text, start: round(starts[k] ?? start + ((end - start) * k) / s.lines.length) }));
    cues.push({ id: s.id, title: s.title, start: round(start), end: round(end), text: segmentText(s), lines });
    console.log(`  ${s.id.padEnd(9)} ${round(start)}s -> ${round(end)}s  (${wordCount(segmentText(s))} words, ${marks.length} marks)`);
  };
  const round = (x: number) => Math.round(x * 10) / 10;

  const note = () => page.locator('[role="status"].small').first();
  const sendReply = async (inv: string, text: string, highlight = true) => {
    const before = (await note().textContent().catch(() => "")) ?? "";
    await moveTo(page.locator("#invite"));
    await page.selectOption("#invite", inv, { force: true, timeout: 15_000 });
    await sleep(300);
    await typeInto(page.locator("#reply"), text);
    await mark();
    await click(page.getByRole("button", { name: "Send reply" }));
    for (let k = 0; k < 120; k++) {
      const cur = (await note().textContent().catch(() => "")) ?? "";
      if (cur && cur !== before && cur.startsWith(inv)) break;
      await sleep(250);
    }
    await sleep(500);
    if (highlight) {
      await scrollToEl(`#card-${inv}`, "center");
      await flash(`card-${inv}`);
      await sleep(1300);
      await scrollToEl("#reply", "center");
    }
  };

  // 1. the problem
  await seg(0, async () => {
    await glide(420, 300);
    await sleep(1500);
    await glide(640, 420);
    await sleep(1500);
  });

  // 2. the Excel file
  await seg(1, async () => {
    await page.goto(`${BASE}/__roster`);
    await setCaption(`2 / ${total}`, segments[1].title);
    await sleep(4000);
    await click(page.locator("#t2"));
    await mark();
    await sleep(2000);
  });

  // 3. upload and launch
  await seg(2, async () => {
    await page.goto(`${BASE}/`);
    await setCaption(`3 / ${total}`, segments[2].title);
    await page.setInputFiles('input[type="file"]', roster("valid/02_campaign_12_creators.xlsx"));
    await sleep(600);
    await mark();
    await click(page.getByRole("button", { name: /upload and start outreach/i }));
    await page.waitForSelector(".alert.good");
    await sleep(1200);
    await click(page.getByRole("link", { name: /open the run/i }));
    await page.waitForSelector(".ring");
    await mark();
    await sleep(2500);
    await scrollToEl("#card-INV-001", "start");
    await sleep(1500);
    const oldest = page.locator("details.mail").last();
    await reveal(oldest);
    await click(oldest.locator("summary"));
    await mark();
    await sleep(2500);
  });
  const runUrl = page.url();

  // 4. fees agreed in code
  await seg(3, async () => {
    await scrollToEl("#reply", "center");
    await sendReply("INV-001", "Yes!");
    await sendReply("INV-002", "Can you do 10000?");
  });

  // 5. never above the maximum
  await seg(4, async () => {
    await sendReply("INV-003", "I need 18000. My audience is 400k and I have other offers.");
    await sendReply("INV-003", "Still not enough, 18000 or nothing.");
    await sendReply("INV-004", "I want 15000");
    await sendReply("INV-004", "ok");
  });

  // 6. escalation
  await seg(5, async () => {
    await sendReply("INV-005", "I need exclusivity", false);
    const esc = page.locator("details.mail", { hasText: "ESCALATION [INV-005]" }).first();
    await reveal(esc);
    await click(esc.locator("summary"));
    await mark();
    await scrollToEl("details.mail[open]", "center");
    await sleep(2500);
  });

  // 7. unclear and opt-out
  await seg(6, async () => {
    await scrollToEl("#reply", "center");
    await sendReply("INV-006", "maybe", false);
    await sendReply("INV-006", "dunno");
    await sendReply("INV-007", "Please stop emailing me.");
  });

  // 8. silence, reminders, the summary
  await seg(7, async () => {
    await scrollToEl("#reply", "center");
    await mark();
    await click(page.getByRole("button", { name: /advance time \+35/i }));
    await page.waitForFunction(() => document.body.innerText.includes("Time moved forward 35"));
    await sleep(1500);
    await scrollToEl("#card-INV-009", "center");
    await sleep(2200);
    await scrollToEl("#reply", "center");
    await mark();
    await click(page.getByRole("button", { name: /advance time \+65/i }));
    await page.waitForFunction(() => document.body.innerText.includes("Time moved forward 65"));
    await sleep(1200);
    await smoothScroll(0);
    await page.waitForSelector(".summary-card");
    await mark();
    await sleep(3500);
    await reveal(page.locator(".summary-card").first());
    await sleep(1500);
  });

  // 9. a bad file
  await seg(8, async () => {
    await page.goto(`${BASE}/`);
    await setCaption(`9 / ${total}`, segments[8].title);
    await page.setInputFiles('input[type="file"]', roster("invalid/multiple_problems.xlsx"));
    await sleep(500);
    await mark();
    await click(page.getByRole("button", { name: /upload and start outreach/i }));
    await page.waitForSelector(".alert.bad");
    await mark();
    await scrollToEl(".alert.bad", "center");
    await sleep(4000);
  });

  // 10. built to be trusted: live site, repo, docs
  await seg(9, async () => {
    await page.goto(LIVE);
    await setCaption(`10 / ${total}`, `Live on Vercel: ${LIVE.replace("https://", "")}`);
    await glide(500, 300);
    await sleep(5000);
    await page.goto(`${LIVE}/docs`);
    await mark();
    await setCaption(`10 / ${total}`, "API docs, with curl examples");
    await sleep(4500);
    await page.goto(GITHUB, { waitUntil: "domcontentloaded" }).catch(() => undefined);
    await mark();
    await setCaption(`10 / ${total}`, "Public code: github.com/arza2010/glowleaf-creator-outreach");
    await sleep(5500);
  });

  await sleep(1500);
  const duration = now();
  await cdp.send("Page.stopScreencast").catch(() => undefined);
  await browser.close();

  fs.writeFileSync(path.join(OUT, "times.json"), JSON.stringify({ frames, duration }));
  fs.writeFileSync(path.join(OUT, "cues.json"), JSON.stringify({ duration: round(duration), cues }, null, 2));
  console.log(`\nRecorded ${frames.length} frames, ${round(duration)} s. Final run: ${runUrl}`);
}

main().catch((e) => {
  console.error("RECORDING FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
