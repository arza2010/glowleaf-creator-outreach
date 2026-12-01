import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/env";

describe("loadConfig", () => {
  it("defaults are safe: outbox email, memory store, test controls off", () => {
    const c = loadConfig({});
    expect(c.email.mode).toBe("outbox");
    expect(c.redis).toBeNull();
    expect(c.testControls).toBe(false);
    expect(c.llm.model).toBe("google/gemini-3.8-flash");
    expect(c.llm.drafting).toBe(true);
    expect(c.engine.reminderAfterMs).toBe(30 * 60_000);
    expect(c.brand).toEqual({ brand: "Glowleaf", signoff: "Team Glowleaf", currency: "INR" });
  });
  it("trims pasted values and strips spaces from app passwords", () => {
    const c = loadConfig({ EMAIL_MODE: " live\n", MAIL_USER: " me@school.edu \n", MAIL_APP_PASSWORD: "abcd efgh ijkl mnop", OPENROUTER_API_KEY: "  sk-or-x \n", ENABLE_TEST_CONTROLS: "TRUE " });
    expect(c.email).toMatchObject({ mode: "live", user: "me@school.edu", appPassword: "abcdefghijklmnop", pollInbox: true });
    expect(c.llm.apiKey).toBe("sk-or-x");
    expect(c.testControls).toBe(true);
  });
  it("live mode without credentials falls back to outbox but remembers what was asked", () => {
    const c = loadConfig({ EMAIL_MODE: "live" });
    expect(c.email.mode).toBe("outbox");
    expect(c.email.requested).toBe("live");
  });
  it("the lazy mailbox poll is throttled by default", () => {
    expect(loadConfig({}).email.pollThrottleMs).toBe(8000);
    expect(loadConfig({ INBOUND_POLL_THROTTLE_MS: "0" }).email.pollThrottleMs).toBe(0);
  });
  it("the classifier has an overall deadline and a hedge delay", () => {
    expect(loadConfig({}).llm).toMatchObject({ classifyTimeoutMs: 15000, hedgeAfterMs: 5000 });
    expect(loadConfig({ LLM_HEDGE_MS: "2500" }).llm.hedgeAfterMs).toBe(2500);
  });
  it("AI drafting has a total time budget", () => {
    expect(loadConfig({}).llm.draftBudgetMs).toBe(7000);
    expect(loadConfig({ LLM_DRAFT_BUDGET_MS: "1500" }).llm.draftBudgetMs).toBe(1500);
  });
  it("timers are configurable in minutes; nonsense falls back to the default", () => {
    expect(loadConfig({ REMINDER_AFTER_MIN: "2", FINAL_WAIT_AFTER_REMINDER_MIN: "3" }).engine).toMatchObject({ reminderAfterMs: 120_000, finalWaitAfterReminderMs: 180_000 });
    expect(loadConfig({ REMINDER_AFTER_MIN: "abc" }).engine.reminderAfterMs).toBe(30 * 60_000);
  });
  it("strips quotes that were pasted around a value", () => {
    const c = loadConfig({ UPSTASH_REDIS_REST_URL: '"https://x.upstash.io"', UPSTASH_REDIS_REST_TOKEN: "'tok'", OPENROUTER_API_KEY: ' "sk-or-x" ', MAIL_USER: '"me@gmail.com"' });
    expect(c.redis).toEqual({ url: "https://x.upstash.io", token: "tok" });
    expect(c.llm.apiKey).toBe("sk-or-x");
    expect(c.email.user).toBe("me@gmail.com");
    expect(loadConfig({ UPSTASH_REDIS_REST_URL: '"', OPENROUTER_API_KEY: '""' }).llm.apiKey).toBeNull(); // a lone or empty pair means unset
  });
  it("accepts the Vercel Upstash integration's variable names", () => {
    expect(loadConfig({ KV_REST_API_URL: "https://x", KV_REST_API_TOKEN: "t" }).redis).toEqual({ url: "https://x", token: "t" });
    expect(loadConfig({ UPSTASH_REDIS_REST_URL: "https://y", UPSTASH_REDIS_REST_TOKEN: "u" }).redis).toEqual({ url: "https://y", token: "u" });
  });
});
