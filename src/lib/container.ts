// Builds the real services from environment variables, once per server instance.

import { loadConfig, type AppConfig } from "@/lib/env";
import { StoreClock } from "@/ports/clock";
import { OutboxEmailPort } from "@/ports/email";
import { FakeLLM } from "@/ports/fake-llm";
import { ImapInbound } from "@/ports/imap";
import { MemoryStore } from "@/ports/memory";
import { OpenRouterLLM } from "@/ports/openrouter";
import { RedisStore } from "@/ports/redis";
import { SmtpEmailPort } from "@/ports/smtp";
import { createServices, type Services } from "@/services/runs";

const g = globalThis as unknown as { __glowleafServices?: Services };

export function buildServices(config: AppConfig): Services {
  const store = config.redis ? RedisStore.fromEnv(config.redis.url, config.redis.token) : new MemoryStore();
  if (!config.redis) console.warn("[glowleaf] No Redis configured: using the in-memory store. Fine for local dev, NOT for production.");
  const email = config.email.mode === "live" ? new SmtpEmailPort(config.email) : new OutboxEmailPort();
  const llm = config.llm.mode === "fake" ? new FakeLLM() : new OpenRouterLLM(config.llm);
  const inbound = config.email.pollInbox ? new ImapInbound(config.email) : null;
  return createServices({ store, email, llm, clock: new StoreClock(store), inbound, config });
}

export function getServices(): Services {
  g.__glowleafServices ??= buildServices(loadConfig());
  return g.__glowleafServices;
}

/** Tests swap in their own services. */
export function setServicesForTests(s: Services | undefined): void {
  g.__glowleafServices = s;
}
