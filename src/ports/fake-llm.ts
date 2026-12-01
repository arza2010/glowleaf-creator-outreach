// A rule-based stand-in for the AI. Used by tests and by LLM_MODE=fake (a local demo with no API key).
// It is deliberately simple. It is never used in production unless someone sets LLM_MODE=fake.

import type { Classification } from "@/core/types";
import { LlmError, type ClassifyInput, type DraftInput, type LLMPort } from "./llm";

export function parseFeeFromText(text: string): number | null {
  const found = new Set<number>();
  // Audience sizes are not fees: "400k followers", "audience of 400k".
  const cleaned = text.replace(/\d[\d,.]*\s*(?:k|m|lakhs?)?\s*(?:followers|subscribers|fans|likes|views)/gi, " ").replace(/(?:audience|following)\s*(?:is|of|:)?\s*\d[\d,.]*\s*(?:k|m|lakhs?)?/gi, " ");
  for (const m of cleaned.matchAll(/(?:₹|rs\.?\s*|inr\s*)?(\d[\d,]*(?:\.\d+)?)\s*(k|lakhs?|lacs?)?\b/gi)) {
    let n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    const unit = (m[2] ?? "").toLowerCase();
    if (unit === "k") n *= 1000;
    else if (unit.startsWith("lakh") || unit.startsWith("lac")) n *= 100000;
    if (n >= 500) found.add(Math.round(n));
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Keyword rules that mimic what the real classifier is asked to do. */
export function ruleClassify(reply: string): Classification {
  const t = reply.trim();
  const lower = t.toLowerCase();
  const base: Classification = {
    decision: "unclear",
    fee_amount: null,
    asks_exclusivity: false,
    asks_ad_reuse: false,
    other_ask: null,
    opt_out: false,
    is_auto_reply: false,
    reasoning_short: "rule-based fake",
  };
  if (t === "") return base;
  if (/out of (the )?office|automatic reply|auto-?reply|automated reply|on vacation/.test(lower)) return { ...base, is_auto_reply: true };

  const optOut = /stop emailing|don'?t (?:email|contact|write)|do not (?:email|contact)|unsubscribe|remove me|leave me alone|never email/.test(lower);
  const asksExclusivity = /exclusiv/.test(lower);
  const asksAdReuse = /\bads?\b|whitelist|usage rights|reuse|re-use|boost/.test(lower);
  let other: string | null = null;
  if (/deadline (?:move|extend|to)|move the deadline|extend the deadline/.test(lower)) other = "deadline change";
  else if (/free (?:product|range|sample)|send me .*free/.test(lower)) other = "free products";
  else if (/advance|upfront|travel|contract|before \d/.test(lower)) other = "other condition";

  const fee = parseFeeFromText(t);
  const negative = /not interested|no,? thanks|no thank|can'?t do|booked|नहीं|pass on this/.test(lower);
  const unsure = /maybe|not sure|let me think|no wait|dunno|\?$/.test(lower) && fee === null;
  const positive = /\b(?:yes|yeah|sure|sounds good|happy to|i'?m in|okay|ok|done|pakka|haan|accept|agree|fine|deal)\b|👍/.test(lower);

  let decision: Classification["decision"] = "unclear";
  if (fee !== null) decision = "propose_fee";
  else if (unsure) decision = "unclear";
  else if (negative || optOut) decision = "decline";
  else if (positive) decision = "accept";

  return { ...base, decision, fee_amount: fee, asks_exclusivity: asksExclusivity, asks_ad_reuse: asksAdReuse, other_ask: other, opt_out: optOut };
}

export class FakeLLM implements LLMPort {
  readonly mode = "fake" as const;
  readonly configured = true;
  classifyCalls: ClassifyInput[] = [];
  draftCalls: DraftInput[] = [];
  /** Queue of failures to throw before answering normally. */
  failures: LlmError[] = [];
  /** Override what classify returns (after failures are used up). */
  classifyImpl: ((i: ClassifyInput) => Classification | Promise<Classification>) | null = null;
  /** Override the drafted paragraph. Return null to make draft() throw. */
  draftImpl: ((i: DraftInput) => string | null | Promise<string | null>) | null = null;

  async classify(input: ClassifyInput): Promise<Classification> {
    this.classifyCalls.push(input);
    const f = this.failures.shift();
    if (f) throw f;
    return this.classifyImpl ? this.classifyImpl(input) : ruleClassify(input.reply);
  }

  async draft(input: DraftInput): Promise<string> {
    this.draftCalls.push(input);
    if (!this.draftImpl) throw new LlmError("not_configured", "fake LLM has no drafter");
    const out = await this.draftImpl(input);
    if (out === null) throw new LlmError("http", "fake draft failure", 500);
    return out;
  }
}
