// Typed environment with defaults (docs/03 "Environment variables"). The only place that reads process.env.
// Everything is trimmed because pasted Vercel env values often carry stray spaces or newlines.

import type { Brand } from "@/core/templates";
import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from "@/core/types";

export interface AppConfig {
  version: string;
  llm: {
    mode: "openrouter" | "fake";
    apiKey: string | null;
    model: string;
    baseUrl: string;
    drafting: boolean; // LLM_DRAFTING=off means templates only
    classifyTimeoutMs: number; // overall budget for one classification, all attempts included
    hedgeAfterMs: number; // start a second identical request if the first has not answered by then
    draftTimeoutMs: number;
    draftBudgetMs: number; // total time all drafts of one operation may take before templates are used
  };
  redis: { url: string; token: string } | null;
  email: {
    mode: "outbox" | "live";
    requested: "outbox" | "live"; // what EMAIL_MODE asked for; differs from mode if credentials are missing
    auth: "password" | "oauth"; // how we log in to the mailbox
    user: string | null;
    appPassword: string | null;
    googleClientId: string | null;
    googleClientSecret: string | null;
    googleRefreshToken: string | null;
    fromName: string;
    smtpHost: string;
    smtpPort: number;
    imapHost: string;
    imapPort: number;
    pollInbox: boolean;
    pollThrottleMs: number; // minimum gap between mailbox polls triggered by reads
    pollBudgetMs: number; // how long a read-triggered mailbox poll may take before it gives up
  };
  engine: EngineConfig;
  brand: Brand;
  testControls: boolean;
  cronSecret: string | null;
}

type Env = Record<string, string | undefined>;

const clean = (v: string | undefined): string | null => {
  let t = (v ?? "").trim();
  // A value pasted with its quotes ("https://...") is a common mistake in dashboards and .env files: strip one matching pair.
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) t = t.slice(1, -1).trim();
  return t === "" ? null : t;
};

function minutes(v: string | undefined, fallback: number): number {
  const n = Number(clean(v));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(env: Env = process.env): AppConfig {
  const brandName = clean(env.BRAND_NAME) ?? "Glowleaf";
  const requested = clean(env.EMAIL_MODE)?.toLowerCase() === "live" ? "live" : "outbox";
  const user = clean(env.MAIL_USER);
  const appPassword = clean(env.MAIL_APP_PASSWORD)?.replace(/\s+/g, "") ?? null; // Google shows app passwords in 4 groups
  const googleClientId = clean(env.GOOGLE_CLIENT_ID);
  const googleClientSecret = clean(env.GOOGLE_CLIENT_SECRET);
  const googleRefreshToken = clean(env.GOOGLE_REFRESH_TOKEN);
  const oauth = googleClientId !== null && googleClientSecret !== null && googleRefreshToken !== null; // preferred when all three are set
  const live = requested === "live" && user !== null && (oauth || appPassword !== null);
  const redisUrl = clean(env.UPSTASH_REDIS_REST_URL) ?? clean(env.KV_REST_API_URL);
  const redisToken = clean(env.UPSTASH_REDIS_REST_TOKEN) ?? clean(env.KV_REST_API_TOKEN);

  return {
    version: clean(env.VERCEL_GIT_COMMIT_SHA)?.slice(0, 7) ?? clean(env.APP_VERSION) ?? "dev",
    llm: {
      mode: clean(env.LLM_MODE)?.toLowerCase() === "fake" ? "fake" : "openrouter",
      apiKey: clean(env.OPENROUTER_API_KEY),
      model: clean(env.LLM_MODEL) ?? "google/gemini-3.8-flash",
      baseUrl: (clean(env.OPENROUTER_BASE_URL) ?? "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
      drafting: clean(env.LLM_DRAFTING)?.toLowerCase() !== "off",
      classifyTimeoutMs: 15_000,
      hedgeAfterMs: Number(clean(env.LLM_HEDGE_MS)) > 0 ? Number(clean(env.LLM_HEDGE_MS)) : 5_000,
      draftTimeoutMs: 8_000,
      draftBudgetMs: Number(clean(env.LLM_DRAFT_BUDGET_MS)) > 0 ? Number(clean(env.LLM_DRAFT_BUDGET_MS)) : 7_000,
    },
    redis: redisUrl && redisToken ? { url: redisUrl, token: redisToken } : null,
    email: {
      mode: live ? "live" : "outbox",
      requested,
      auth: oauth ? "oauth" : "password",
      user,
      appPassword,
      googleClientId,
      googleClientSecret,
      googleRefreshToken,
      fromName: clean(env.EMAIL_FROM_NAME) ?? brandName,
      smtpHost: clean(env.SMTP_HOST) ?? "smtp.gmail.com",
      smtpPort: Number(clean(env.SMTP_PORT)) || 465,
      imapHost: clean(env.IMAP_HOST) ?? "imap.gmail.com",
      imapPort: Number(clean(env.IMAP_PORT)) || 993,
      pollInbox: live && clean(env.INBOUND_POLL)?.toLowerCase() !== "off",
      pollBudgetMs: Number(clean(env.INBOUND_POLL_BUDGET_MS)) > 0 ? Number(clean(env.INBOUND_POLL_BUDGET_MS)) : 8000,
      pollThrottleMs: Number.isFinite(Number(clean(env.INBOUND_POLL_THROTTLE_MS))) && clean(env.INBOUND_POLL_THROTTLE_MS) !== null ? Number(clean(env.INBOUND_POLL_THROTTLE_MS)) : 8000,
    },
    engine: {
      ...DEFAULT_ENGINE_CONFIG,
      reminderAfterMs: minutes(env.REMINDER_AFTER_MIN, 30) * 60_000,
      finalWaitAfterReminderMs: minutes(env.FINAL_WAIT_AFTER_REMINDER_MIN, 30) * 60_000,
    },
    brand: {
      brand: brandName,
      signoff: clean(env.SIGNOFF) ?? `Team ${brandName}`,
      currency: clean(env.CURRENCY_LABEL) ?? "INR",
    },
    testControls: clean(env.ENABLE_TEST_CONTROLS)?.toLowerCase() === "true",
    cronSecret: clean(env.CRON_SECRET),
  };
}
