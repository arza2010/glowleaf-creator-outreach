// Checks your accounts work, using .env.local. Sends nothing to anyone except (optionally) the address you give.
//   npm run check:llm                       one real classification call through OpenRouter
//   npm run check:mail                      logs in to SMTP and IMAP, counts inbox messages
//   npm run check:mail -- --send-to me@x.com  also sends ONE test email to that address
//   npm run check:redis                     writes, reads and deletes one test key in Upstash

import path from "node:path";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { loadConfig } from "../src/lib/env";
import { OpenRouterLLM } from "../src/ports/openrouter";
import { accessTokenProvider, imapAuth, smtpAuth } from "../src/ports/mail-auth";
import { RedisStore } from "../src/ports/redis";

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

async function checkRedis() {
  if (!cfg.redis) throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set in .env.local (the REST ones, not the redis:// connection string)");
  const store = RedisStore.fromEnv(cfg.redis.url, cfg.redis.token);
  const t0 = Date.now();
  const name = `check:${Date.now()}`;
  await store.setIdem(name, { ok: true });
  const back = (await store.getIdem(name)) as { ok?: boolean } | null;
  if (!back?.ok) throw new Error("wrote a value but could not read it back");
  const lockOk = await store.withLock(`check-${Date.now()}`, async () => true);
  console.log(`Redis OK in ${Date.now() - t0} ms: write, read and lock all work (${cfg.redis.url.replace(/^https?:\/\//, "").split(".")[0]}...)`);
  if (!lockOk) throw new Error("lock failed");
}

async function checkMail() {
  const e = cfg.email;
  if (!e.user || (e.auth === "password" && !e.appPassword)) throw new Error("Set MAIL_USER plus either MAIL_APP_PASSWORD, or GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REFRESH_TOKEN, in .env.local");
  console.log(`Mailbox: ${e.user} (login by ${e.auth === "oauth" ? "Google OAuth" : "App Password"})`);
  const getToken = accessTokenProvider(e);
  if (e.auth === "oauth") {
    await getToken();
    console.log("Google OAuth token refresh OK");
  }
  const transport = nodemailer.createTransport({ host: e.smtpHost, port: e.smtpPort, secure: e.smtpPort === 465, auth: smtpAuth(e), connectionTimeout: 10_000 });
  await transport.verify();
  console.log(`SMTP login OK (${e.smtpHost}:${e.smtpPort})`);

  const imap = new ImapFlow({ host: e.imapHost, port: e.imapPort, secure: true, auth: await imapAuth(e, getToken), logger: false });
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
    else if (mode === "redis") await checkRedis();
    else throw new Error("Usage: tsx scripts/check-setup.ts llm|mail|redis");
    console.log("\nOK");
  } catch (err) {
    console.error("\nFAILED:", err instanceof Error ? err.message : err);
    if (mode === "mail") console.error("Common causes: IMAP not enabled in Gmail settings; wrong App Password; OAuth refresh token expired (npm run oauth:google); or a Workspace admin blocking third-party apps (then use a personal Gmail).");
    process.exit(1);
  }
})();
