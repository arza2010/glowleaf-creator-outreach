// LLM adapter for OpenRouter (OpenAI-compatible chat completions API, plain fetch, no SDK).
// classify(): temperature 0, 15 s timeout, JSON output validated with zod, one repair retry.
// draft(): short timeout, no repair: the draft guard decides if the text is usable, else the template is used.

import { parseClassification } from "@/core/classification";
import type { Classification } from "@/core/types";
import type { AppConfig } from "@/lib/env";
import { LlmError, type ClassifyInput, type DraftInput, type LLMPort } from "./llm";
import { loadPrompt } from "./prompts";

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
type Msg = { role: "system" | "user" | "assistant"; content: string };

const MAX_REPLY_CHARS = 8000;

/** Pull a JSON object out of model text, tolerating code fences and stray prose. */
export function extractJson(text: string): unknown {
  let t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("no JSON object in the reply");
  }
}

/** The creator's text goes inside <reply> tags; make sure it cannot close the tag early. */
export function wrapReply(reply: string, offeredFee: number): string {
  const safe = reply.slice(0, MAX_REPLY_CHARS).replace(/<\/?\s*reply\s*>/gi, "[tag removed]");
  return `offered_fee: ${offeredFee}\n\n<reply>\n${safe}\n</reply>`;
}

function strictSchema(json: unknown): unknown {
  // Strict JSON-schema mode rejects some keywords; keep the structure, drop the extras.
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (n && typeof n === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
        if (k === "$schema" || k === "title" || k === "maxLength") continue;
        out[k] = walk(v);
      }
      return out;
    }
    return n;
  };
  return walk(json);
}

/**
 * Run a request; if it has not finished after `afterMs`, start a second identical one and take whichever succeeds first.
 * Cuts the tail latency of a provider that now and then stalls. A fast failure (bad key, bad request) is returned at once.
 */
export function hedged<T>(run: () => Promise<T>, afterMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let pending = 1;
    let done = false;
    let firstError: unknown;
    const start = () =>
      run().then(
        (v) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          firstError ??= e;
          if (--pending === 0 && !done) {
            done = true;
            clearTimeout(timer);
            reject(firstError);
          }
        },
      );
    const timer = setTimeout(() => {
      if (!done) {
        pending++;
        void start();
      }
    }, afterMs);
    void start();
  });
}

export class OpenRouterLLM implements LLMPort {
  readonly mode = "openrouter" as const;
  /** 0 = strict JSON schema + low reasoning effort, 1 = plain JSON mode, 2 = no extras. Steps down if the provider answers 400/422. */
  private level = 0;

  constructor(
    private readonly cfg: AppConfig["llm"],
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  get configured(): boolean {
    return !!this.cfg.apiKey;
  }

  async classify(input: ClassifyInput): Promise<Classification> {
    const deadline = Date.now() + this.cfg.classifyTimeoutMs; // one overall budget for every attempt, repair and hedge together
    return hedged(() => this.classifyAttempt(input, deadline), this.cfg.hedgeAfterMs);
  }

  private async classifyAttempt(input: ClassifyInput, deadline: number): Promise<Classification> {
    const system = loadPrompt("classify-reply.system.md");
    const schema = strictSchema(JSON.parse(loadPrompt("classification.schema.json")));
    const messages: Msg[] = [
      { role: "system", content: system },
      { role: "user", content: wrapReply(input.reply, input.offered_fee) },
    ];
    let lastProblem = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const content = await this.chat(messages, { temperature: 0, maxTokens: 2000, timeoutMs: this.cfg.classifyTimeoutMs, schema, deadline });
      try {
        const parsed = parseClassification(extractJson(content));
        if (parsed.ok) return parsed.value;
        lastProblem = parsed.error;
      } catch (e) {
        lastProblem = e instanceof Error ? e.message : String(e);
      }
      messages.push(
        { role: "assistant", content },
        {
          role: "user",
          content: `That output was not valid (${lastProblem}). Reply again with ONLY one JSON object containing exactly these keys: decision, fee_amount, asks_exclusivity, asks_ad_reuse, other_ask, opt_out, is_auto_reply, reasoning_short.`,
        },
      );
    }
    throw new LlmError("invalid", `classifier output stayed invalid after one repair: ${lastProblem}`);
  }

  async draft(input: DraftInput): Promise<string> {
    const content = await this.chat(
      [
        { role: "system", content: loadPrompt("draft-email.system.md") },
        { role: "user", content: JSON.stringify(input.facts) },
      ],
      { temperature: 0.3, maxTokens: 1500, timeoutMs: this.cfg.draftTimeoutMs, schema: null },
    );
    return content.trim().replace(/^```(?:\w+)?\s*|\s*```$/g, "").trim();
  }

  /** One chat completion. Returns the message text. Throws LlmError. */
  private async chat(messages: Msg[], o: { temperature: number; maxTokens: number; timeoutMs: number; schema: unknown | null; deadline?: number }): Promise<string> {
    if (!this.cfg.apiKey) throw new LlmError("not_configured", "OPENROUTER_API_KEY is not set");
    let lastErr: LlmError | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.once(messages, o);
      } catch (e) {
        if (!(e instanceof LlmError)) throw e;
        lastErr = e;
        const transient = e.kind === "network" || (e.kind === "http" && (e.status === 429 || (e.status ?? 0) >= 500));
        if (!transient || (o.deadline !== undefined && o.deadline - Date.now() < 700)) throw e; // timeouts are not retried here: the queue retries later
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw lastErr ?? new LlmError("network", "unknown failure");
  }

  private async once(messages: Msg[], o: { temperature: number; maxTokens: number; timeoutMs: number; schema: unknown | null; deadline?: number }): Promise<string> {
    const budget = Math.min(o.timeoutMs, (o.deadline ?? Number.POSITIVE_INFINITY) - Date.now());
    if (budget <= 20) throw new LlmError("timeout", "no time left for another attempt");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    const body: Record<string, unknown> = {
      model: this.cfg.model,
      messages,
      temperature: o.temperature,
      max_tokens: o.maxTokens,
    };
    // Thinking models (Gemini) spend part of max_tokens on reasoning, so keep it low and the budget generous.
    if (this.level === 0) body.reasoning = { effort: "low" };
    if (o.schema && this.level === 0) {
      body.response_format = { type: "json_schema", json_schema: { name: "reply_classification", strict: true, schema: o.schema } };
    } else if (o.schema && this.level === 1) {
      body.response_format = { type: "json_object" };
    }
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.cfg.baseUrl}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "Glowleaf creator outreach",
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      clearTimeout(timer);
      if (controller.signal.aborted) throw new LlmError("timeout", `no answer within ${Math.round(budget)} ms`);
      throw new LlmError("network", e instanceof Error ? e.message : String(e));
    }
    try {
      const text = await res.text();
      if (!res.ok) {
        // The provider rejected one of the optional parameters: step down one level and try again.
        if ((res.status === 400 || res.status === 422) && this.level < 2) {
          this.level++;
          clearTimeout(timer);
          return await this.once(messages, o);
        }
        throw new LlmError("http", `OpenRouter HTTP ${res.status}: ${text.slice(0, 160)}`, res.status);
      }
      let data: { choices?: { message?: { content?: unknown } }[]; error?: { message?: string; code?: number } };
      try {
        data = JSON.parse(text);
      } catch {
        throw new LlmError("invalid", "OpenRouter returned a non-JSON body");
      }
      if (data.error) throw new LlmError("http", `OpenRouter error: ${String(data.error.message).slice(0, 160)}`, typeof data.error.code === "number" ? data.error.code : 502);
      const content = data.choices?.[0]?.message?.content;
      if (typeof content === "string" && content.trim() !== "") return content;
      if (Array.isArray(content)) {
        const joined = content.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
        if (joined.trim() !== "") return joined;
      }
      throw new LlmError("invalid", "OpenRouter returned no message content");
    } catch (e) {
      if (e instanceof LlmError) throw e;
      if (controller.signal.aborted) throw new LlmError("timeout", `no answer within ${o.timeoutMs} ms`);
      throw new LlmError("network", e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
    }
  }
}
