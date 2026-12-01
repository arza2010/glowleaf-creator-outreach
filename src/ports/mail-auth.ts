// How the app logs in to the mailbox: an App Password, or Google OAuth2 (works without 2-Step Verification on the account).

import type { AppConfig } from "@/lib/env";

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
/** The scope Gmail's SMTP and IMAP servers accept for OAuth2. */
export const GMAIL_SCOPE = "https://mail.google.com/";

export const usesOAuth = (cfg: AppConfig["email"]) => cfg.auth === "oauth";

/** nodemailer login block. With OAuth2, nodemailer refreshes the access token itself. */
export function smtpAuth(cfg: AppConfig["email"]) {
  if (usesOAuth(cfg)) {
    return { type: "OAuth2" as const, user: cfg.user ?? "", clientId: cfg.googleClientId ?? "", clientSecret: cfg.googleClientSecret ?? "", refreshToken: cfg.googleRefreshToken ?? "" };
  }
  return { user: cfg.user ?? "", pass: cfg.appPassword ?? "" };
}

/** Exchange the long-lived refresh token for a short-lived access token (cached until shortly before it expires). */
export function accessTokenProvider(cfg: AppConfig["email"], fetchImpl: FetchLike = (u, i) => fetch(u, i)): () => Promise<string> {
  let cached: { token: string; expires: number } | null = null;
  return async () => {
    if (cached && cached.expires > Date.now() + 60_000) return cached.token;
    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cfg.googleClientId ?? "", client_secret: cfg.googleClientSecret ?? "", refresh_token: cfg.googleRefreshToken ?? "", grant_type: "refresh_token" }),
    });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !data.access_token) {
      const hint =
        data.error === "invalid_grant"
          ? " The refresh token was revoked or has expired (apps in Google's 'Testing' mode lose refresh tokens after 7 days). Run `npm run oauth:google` again."
          : data.error === "invalid_client"
            ? " GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is wrong."
            : "";
      throw new Error(`Google token refresh failed (${data.error ?? res.status}).${hint}`);
    }
    cached = { token: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 };
    return cached.token;
  };
}

/** imapflow login block. */
export async function imapAuth(cfg: AppConfig["email"], getToken: () => Promise<string>) {
  if (usesOAuth(cfg)) return { user: cfg.user ?? "", accessToken: await getToken() };
  return { user: cfg.user ?? "", pass: cfg.appPassword ?? "" };
}
