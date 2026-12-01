// An in-process copy of the whole app (memory store, fake clock, fake LLM, outbox email) driven through the real route handlers.
import { loadConfig } from "@/lib/env";
import { setServicesForTests } from "@/lib/container";
import { FakeClock } from "@/ports/clock";
import { OutboxEmailPort, type EmailPort } from "@/ports/email";
import { FakeLLM } from "@/ports/fake-llm";
import { MemoryInbox } from "@/ports/inbound";
import { MemoryStore } from "@/ports/memory";
import { createServices, type Services } from "@/services/runs";
import type { OutboxEmail, Run } from "@/core/types";
import { POST as uploadPOST } from "@/app/api/upload/route";
import { POST as repliesPOST } from "@/app/api/replies/route";
import { POST as tickPOST, GET as tickGET } from "@/app/api/tick/route";
import { GET as healthGET } from "@/app/api/health/route";
import { GET as runsGET } from "@/app/api/runs/route";
import { GET as runGET } from "@/app/api/runs/[runId]/route";
import { GET as outboxGET } from "@/app/api/runs/[runId]/outbox/route";
import { GET as mailGET } from "@/app/api/outbox/route";
import { POST as inboundPOST } from "@/app/api/inbound-email/route";
import { readRoster } from "./fixtures";

export interface Harness {
  svc: Services;
  store: MemoryStore;
  clock: FakeClock;
  llm: FakeLLM;
  inbox: MemoryInbox;
  email: EmailPort;
  upload(fixture: string, opts?: { headers?: Record<string, string>; field?: string }): Promise<{ status: number; json: any; res: Response }>;
  uploadRaw(bytes: Uint8Array, contentType?: string | null, headers?: Record<string, string>): Promise<{ status: number; json: any; res: Response }>;
  reply(body: Record<string, unknown> | string, headers?: Record<string, string>): Promise<{ status: number; json: any; res: Response }>;
  tick(body?: Record<string, unknown>): Promise<{ status: number; json: any; res: Response }>;
  advanceMinutes(m: number): Promise<any>;
  run(runId: string): Promise<Run>;
  mail(): Promise<OutboxEmail[]>;
  creatorMail(run: Run): OutboxEmail[];
  call(handler: (req: Request, ctx?: any) => Promise<Response>, req: Request, ctx?: any): Promise<{ status: number; json: any; res: Response }>;
  routes: Record<string, any>;
}

const BASE = "http://localhost";

export function makeHarness(opts: { env?: Record<string, string>; email?: EmailPort; llm?: FakeLLM; withInbox?: boolean } = {}): Harness {
  const config = loadConfig({ ENABLE_TEST_CONTROLS: "true", LLM_DRAFTING: "off", INBOUND_POLL_THROTTLE_MS: "0", ...opts.env });
  const store = new MemoryStore();
  const clock = new FakeClock();
  const llm = opts.llm ?? new FakeLLM();
  const inbox = new MemoryInbox();
  const email = opts.email ?? new OutboxEmailPort();
  const withInbox = opts.withInbox ?? false;
  const cfg = withInbox ? { ...config, email: { ...config.email, pollInbox: true, user: "outreach@example.com" } } : config;
  const svc = createServices({ store, email, llm, clock, inbound: withInbox ? inbox : null, config: cfg });
  setServicesForTests(svc);

  const call = async (handler: any, req: Request, ctx?: any) => {
    const res: Response = await handler(req, ctx);
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { __notJson: text.slice(0, 200) };
    }
    return { status: res.status, json, res };
  };

  const h: Harness = {
    svc,
    store,
    clock,
    llm,
    inbox,
    email,
    call,
    routes: { uploadPOST, repliesPOST, tickPOST, tickGET, healthGET, runsGET, runGET, outboxGET, mailGET, inboundPOST },
    async upload(fixture, o = {}) {
      const form = new FormData();
      form.append(o.field ?? "file", new Blob([readRoster(fixture) as BlobPart]), fixture.split("/").pop());
      return call(uploadPOST, new Request(`${BASE}/api/upload`, { method: "POST", body: form, headers: o.headers }));
    },
    async uploadRaw(bytes, contentType = "application/octet-stream", headers = {}) {
      const h2: Record<string, string> = { ...headers };
      if (contentType !== null) h2["content-type"] = contentType;
      return call(uploadPOST, new Request(`${BASE}/api/upload`, { method: "POST", body: bytes as BodyInit, headers: h2 }));
    },
    async reply(body, headers = {}) {
      const isString = typeof body === "string";
      return call(repliesPOST, new Request(`${BASE}/api/replies`, { method: "POST", body: isString ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...headers } }));
    },
    async tick(body = {}) {
      return call(tickPOST, new Request(`${BASE}/api/tick`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    },
    async advanceMinutes(m) {
      return (await h.tick({ advance_seconds: m * 60 })).json;
    },
    async run(runId) {
      const r = await call(runGET, new Request(`${BASE}/api/runs/${runId}`), { params: Promise.resolve({ runId }) });
      return r.json as Run;
    },
    async mail() {
      return (await call(mailGET, new Request(`${BASE}/api/outbox?limit=300`))).json.emails;
    },
    creatorMail(run) {
      return run.outbox.filter((e) => !["escalation", "summary", "rejection_notice"].includes(e.kind));
    },
  };
  return h;
}

/** Summary lines of a run's summary emails. */
export const summaryEmails = (run: Run) => run.outbox.filter((e) => e.kind === "summary");
export const escalations = (run: Run) => run.outbox.filter((e) => e.kind === "escalation");
