// One-time Google OAuth consent. Gets a refresh token for the mailbox and writes it into .env.local (never prints it).
//   npm run oauth:google
// Needs in .env.local first: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (an OAuth client of type "Desktop app"), and MAIL_USER.

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { GMAIL_SCOPE, GOOGLE_TOKEN_URL } from "../src/ports/mail-auth";

const envPath = path.join(process.cwd(), ".env.local");
try {
  process.loadEnvFile(envPath);
} catch {
  console.error("No .env.local found. Copy .env.example to .env.local first.");
  process.exit(1);
}

const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
const user = process.env.MAIL_USER?.trim();
if (!clientId || !clientSecret || !user) {
  console.error("Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and MAIL_USER in .env.local first (see README, step 2).");
  process.exit(1);
}

const PORT = 53682;
const redirect = `http://127.0.0.1:${PORT}/callback`;
const state = randomBytes(16).toString("hex");
const authUrl =
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: GMAIL_SCOPE, access_type: "offline", prompt: "consent", login_hint: user, state }).toString();

function saveToken(token: string) {
  let text = fs.readFileSync(envPath, "utf8");
  if (/^GOOGLE_REFRESH_TOKEN=.*$/m.test(text)) text = text.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m, `GOOGLE_REFRESH_TOKEN=${token}`);
  else text += `${text.endsWith("\n") ? "" : "\n"}GOOGLE_REFRESH_TOKEN=${token}\n`;
  fs.writeFileSync(envPath, text);
}

const page = (msg: string) => `<!doctype html><meta charset="utf-8"><title>Glowleaf</title><body style="font:16px system-ui;max-width:32rem;margin:4rem auto"><h2>${msg}</h2><p>You can close this tab and go back to the terminal.</p>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (url.pathname !== "/callback") {
    res.writeHead(404).end();
    return;
  }
  const finish = (code: number, msg: string, exit: number) => {
    res.writeHead(code, { "content-type": "text/html; charset=utf-8" }).end(page(msg));
    server.close();
    setTimeout(() => process.exit(exit), 200);
  };
  if (url.searchParams.get("error")) {
    console.error(`\nGoogle said: ${url.searchParams.get("error")}. If this is "access_denied" on a school account, the Workspace admin may block third-party apps; use a personal Gmail instead.`);
    return finish(400, "Not authorised", 1);
  }
  if (url.searchParams.get("state") !== state || !url.searchParams.get("code")) {
    console.error("\nUnexpected callback (state mismatch). Nothing was saved.");
    return finish(400, "Something went wrong", 1);
  }
  const r = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: url.searchParams.get("code")!, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, grant_type: "authorization_code" }),
  });
  const data = (await r.json().catch(() => ({}))) as { refresh_token?: string; error?: string; error_description?: string };
  if (!r.ok || !data.refresh_token) {
    console.error(`\nToken exchange failed: ${data.error ?? r.status}${data.error_description ? ` (${data.error_description})` : ""}${r.ok ? " (no refresh token returned: revoke the app at myaccount.google.com/permissions and run this again)" : ""}`);
    return finish(500, "Token exchange failed", 1);
  }
  saveToken(data.refresh_token);
  console.log("\nSaved GOOGLE_REFRESH_TOKEN to .env.local. Now run: npm run check:mail -- --send-to <an address you own>");
  finish(200, "Connected. The refresh token was saved.", 0);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Opening Google's consent page for ${user}. If a browser does not open, open this link yourself:\n\n${authUrl}\n`);
  if (process.platform === "darwin") execFile("open", [authUrl]);
  else if (process.platform === "win32") execFile("cmd", ["/c", "start", "", authUrl]);
  else execFile("xdg-open", [authUrl]);
  setTimeout(() => {
    console.error("Timed out after 5 minutes. Run again when ready.");
    process.exit(1);
  }, 5 * 60_000);
});
