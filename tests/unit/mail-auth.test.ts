import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/env";
import { accessTokenProvider, imapAuth, smtpAuth, GMAIL_SCOPE } from "@/ports/mail-auth";

const oauthEnv = { EMAIL_MODE: "live", MAIL_USER: "me@gmail.com", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", GOOGLE_REFRESH_TOKEN: "rt" };

describe("mailbox login configuration", () => {
  it("uses OAuth when all three Google values are set, and that is enough for live mode (no App Password needed)", () => {
    const c = loadConfig(oauthEnv).email;
    expect(c).toMatchObject({ mode: "live", auth: "oauth", pollInbox: true });
  });
  it("a partial OAuth setup does not count; the App Password is used if present, otherwise live falls back to outbox", () => {
    expect(loadConfig({ ...oauthEnv, GOOGLE_REFRESH_TOKEN: "" }).email).toMatchObject({ mode: "outbox", auth: "password" });
    expect(loadConfig({ ...oauthEnv, GOOGLE_REFRESH_TOKEN: "", MAIL_APP_PASSWORD: "abcd efgh" }).email).toMatchObject({ mode: "live", auth: "password" });
  });
  it("builds the right login blocks", () => {
    const o = loadConfig(oauthEnv).email;
    expect(smtpAuth(o)).toEqual({ type: "OAuth2", user: "me@gmail.com", clientId: "cid", clientSecret: "sec", refreshToken: "rt" });
    const p = loadConfig({ EMAIL_MODE: "live", MAIL_USER: "me@gmail.com", MAIL_APP_PASSWORD: "ab cd" }).email;
    expect(smtpAuth(p)).toEqual({ user: "me@gmail.com", pass: "abcd" });
    expect(GMAIL_SCOPE).toBe("https://mail.google.com/");
  });
});

describe("Google access tokens", () => {
  const cfg = loadConfig(oauthEnv).email;
  const ok = (token: string, expires = 3600) => new Response(JSON.stringify({ access_token: token, expires_in: expires }), { status: 200 });

  it("exchanges the refresh token, and caches the access token until shortly before it expires", async () => {
    const calls: { url: string; body: string }[] = [];
    const get = accessTokenProvider(cfg, async (url, init) => {
      calls.push({ url, body: String(init.body) });
      return ok(`tok${calls.length}`);
    });
    expect(await get()).toBe("tok1");
    expect(await get()).toBe("tok1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(calls[0].body);
    expect(Object.fromEntries(form)).toEqual({ client_id: "cid", client_secret: "sec", refresh_token: "rt", grant_type: "refresh_token" });
  });
  it("refreshes again once the token is about to expire", async () => {
    let n = 0;
    const get = accessTokenProvider(cfg, async () => ok(`tok${++n}`, 30)); // 30 s lifetime is inside the 60 s safety margin
    expect(await get()).toBe("tok1");
    expect(await get()).toBe("tok2");
  });
  it("explains an expired or revoked refresh token and a wrong client", async () => {
    const bad = (error: string) => accessTokenProvider(cfg, async () => new Response(JSON.stringify({ error }), { status: 400 }));
    await expect(bad("invalid_grant")()).rejects.toThrow(/expired|revoked.*npm run oauth:google/s);
    await expect(bad("invalid_client")()).rejects.toThrow(/GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET/);
    await expect(bad("other")()).rejects.toThrow(/token refresh failed \(other\)/);
  });
  it("gives imapflow an access token for OAuth and the password otherwise", async () => {
    expect(await imapAuth(cfg, async () => "AT")).toEqual({ user: "me@gmail.com", accessToken: "AT" });
    const p = loadConfig({ EMAIL_MODE: "live", MAIL_USER: "me@gmail.com", MAIL_APP_PASSWORD: "pw" }).email;
    expect(await imapAuth(p, async () => "never")).toEqual({ user: "me@gmail.com", pass: "pw" });
  });
});
