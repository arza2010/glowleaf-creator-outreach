// Upstash's free plan allows 500K commands a month. A pinger calling /api/tick every minute makes 43,200 ticks a month,
// so an idle tick must cost almost nothing and a busy one must stay bounded.
import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/env";
import { FakeClock, StoreClock } from "@/ports/clock";
import { OutboxEmailPort } from "@/ports/email";
import { FakeLLM } from "@/ports/fake-llm";
import { MemoryInbox } from "@/ports/inbound";
import { RedisStore } from "@/ports/redis";
import { createServices } from "@/services/runs";
import { FakeRedis } from "../helpers/fake-redis";
import { readRoster } from "../helpers/fixtures";

function setup() {
  const fake = new FakeRedis();
  const counter = { n: 0, byCommand: new Map<string, number>() };
  const counting = new Proxy(fake, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r);
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        counter.n++;
        counter.byCommand.set(String(p), (counter.byCommand.get(String(p)) ?? 0) + 1);
        return v.apply(t, a);
      };
    },
  });
  const store = new RedisStore(counting as unknown as FakeRedis);
  const base = loadConfig({ ENABLE_TEST_CONTROLS: "true", LLM_DRAFTING: "off", INBOUND_POLL_THROTTLE_MS: "0" });
  const config = { ...base, email: { ...base.email, pollInbox: true, user: "outreach@example.com" } };
  const clock = new FakeClock();
  const svc = createServices({ store, email: new OutboxEmailPort(), llm: new FakeLLM(), clock, inbound: new MemoryInbox(), config });
  return { svc, counter, clock, store };
}

describe("Redis command budget of the pinger's tick", () => {
  it("an idle tick (nothing open) costs at most 3 commands, about 130K a month at one tick a minute", async () => {
    const { svc, counter } = setup();
    counter.n = 0;
    const t = await svc.tick({});
    expect(t.status).toBe(200);
    expect(t.body.runs_checked).toBe(0);
    expect(counter.n).toBeLessThanOrEqual(3);
  });

  it("a tick with open runs reads them in one batch and stays bounded (does not grow by 2 per run any more)", async () => {
    const { svc, counter } = setup();
    for (let i = 0; i < 6; i++) await svc.upload(readRoster("valid/02_campaign_12_creators.xlsx"));
    counter.n = 0;
    counter.byCommand.clear();
    await svc.tick({});
    const six = counter.n;
    expect(counter.byCommand.get("mget")).toBeGreaterThanOrEqual(1);
    expect(counter.byCommand.get("get") ?? 0).toBeLessThanOrEqual(4); // never one GET per run
    expect(six).toBeLessThanOrEqual(14);

    const one = setup();
    await one.svc.upload(readRoster("valid/02_campaign_12_creators.xlsx"));
    one.counter.n = 0;
    await one.svc.tick({});
    expect(six - one.counter.n).toBeLessThanOrEqual(2); // 6 runs cost at most 2 more than 1 run
  });

  it("the clock does not ask Redis for its offset on every call", async () => {
    const { store, counter } = setup();
    const clock = new StoreClock(store, 5000);
    counter.n = 0;
    for (let i = 0; i < 20; i++) await clock.now();
    expect(counter.n).toBe(1);
    await clock.advance(60);
    const before = counter.n;
    await clock.now();
    expect(counter.n).toBe(before); // advance() refreshed the cache itself
  });

  it("a dead run id left in the active set is dropped, not retried on every tick", async () => {
    const { svc, store, counter } = setup();
    const up = await svc.upload(readRoster("valid/01_official_sample.xlsx"));
    const id = up.body.run_id as string;
    // simulate the run's key expiring while its id is still in the active set
    (store as unknown as { r: FakeRedis }).r.data.delete(`run:${id}`);
    expect(await store.activeRunIds()).toContain(id);
    await svc.tick({});
    expect(await store.activeRunIds()).not.toContain(id);
    counter.n = 0;
    await svc.tick({});
    expect(counter.n).toBeLessThanOrEqual(3);
  });
});
