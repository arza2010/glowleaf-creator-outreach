// Checks your accounts work, using .env.local. Sends nothing to anyone except (optionally) the address you give.
//   npm run check:llm                       one real classification call through OpenRouter
//   npm run check:mail                      logs in to SMTP and IMAP, counts inbox messages
//   npm run check:mail -- --send-to me@x.com  also sends ONE test email to that address

import path from "node:path";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { loadConfig } from "../src/lib/env";
import { OpenRouterLLM } from "../src/ports/openrouter";

for (const f of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(path.join(process.cwd(), f));
  } catch {
    /* not present */
  }
}

const mode = process.argv[2];
const cfg = loadConfig();

async function checkLlm() {
  if (!cfg.llm.apiKey) throw new Error("OPENROUTER_API_KEY is not set in .env.local");
  const llm = new OpenRouterLLM(cfg.llm);
  console.log(`Model: ${cfg.llm.model}`);
  const t0 = Date.now();
  const c = await llm.classify({ reply: "Can you do 12000? Then I'm in.", offered_fee: 10000 });
  console.log(`classify OK in ${Date.now() - t0} ms ->`, JSON.stringify(c));
  if (c.decision !== "propose_fee" || c.fee_amount !== 12000) console.log("WARNING: unexpected classification for this easy reply");
  const d = await llm.draft({ kind: "thanks_decline", facts: { kind: "thanks_decline", first_name: "Riya", campaign: "Glow Serum Launch", deliverables: "1 Reel", post_deadline: "15 December 2026" } });
  console.log("draft OK ->", d.slice(0, 160).replace(/\s+/g, " "));
}

async function checkMail() {
  const e = cfg.email;
  if (!e.user || !e.appPassword) throw new Error("MAIL_USER and MAIL_APP_PASSWORD must be set in .env.local");
  console.log(`Mailbox: ${e.user}`);
  const transport = nodemailer.createTransport({ host: e.smtpHost, port: e.smtpPort, secure: e.smtpPort === 465, auth: { user: e.user, pass: e.appPassword }, connectionTimeout: 10_000 });
  await transport.verify();
  console.log(`SMTP login OK (${e.smtpHost}:${e.smtpPort})`);

  const imap = new ImapFlow({ host: e.imapHost, port: e.imapPort, secure: true, auth: { user: e.user, pass: e.appPassword }, logger: false });
  imap.on("error", () => undefined);
  await imap.connect();
  try {
    const status = await imap.status("INBOX", { messages: true, unseen: true });
    if (!status) throw new Error("IMAP connected but INBOX could not be read");
    console.log(`IMAP login OK (${e.imapHost}): INBOX has ${status.messages} messages, ${status.unseen} unread. The app only READS; it never changes or deletes mail.`);
  } finally {
    await imap.logout();
  }

  const i = process.argv.indexOf("--send-to");
  if (i > 0 && process.argv[i + 1]) {
    const to = process.argv[i + 1];
    await transport.sendMail({ from: { name: e.fromName, address: e.user }, to, subject: "[TEST] Glowleaf outreach mail check", text: "This is a one-off test from npm run check:mail. Reply to it if you like; the app only reads replies from creators in open runs." });
    console.log(`Test email sent to ${to}`);
  }
}

(async () => {
  try {
    if (mode === "llm") await checkLlm();
    else if (mode === "mail") await checkMail();
    else throw new Error("Usage: tsx scripts/check-setup.ts llm|mail");
    console.log("\nOK");
  } catch (err) {
    console.error("\nFAILED:", err instanceof Error ? err.message : err);
    if (mode === "mail") console.error("If this is a school (Google Workspace) account, your admin may have disabled App Passwords. A personal Gmail works the same way.");
    process.exit(1);
  }
})();
