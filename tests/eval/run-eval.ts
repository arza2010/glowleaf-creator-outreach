// Opt-in eval: runs fixtures/replies/replies.json through the REAL classifier (OpenRouter) and reports agreement.
//   npm run eval            (needs OPENROUTER_API_KEY in the environment or .env.local)
// Prints per-field agreement and every failure. Exits 1 on any invariant failure or < 95% agreement on non-borderline cases.

import fs from "node:fs";
import path from "node:path";
import { decide } from "../../src/core/engine";
import type { Classification } from "../../src/core/types";
import { loadConfig } from "../../src/lib/env";
import { OpenRouterLLM } from "../../src/ports/openrouter";
import { makeInvitation, NOW } from "../helpers/builders";

for (const f of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(path.join(process.cwd(), f));
  } catch {
    /* file not present */
  }
}

interface Case {
  id: string;
  context: { offered_fee: number; standard_fee: number; max_fee: number; counter_sent: boolean; clarifications_sent: number };
  reply: string;
  expected: { classification: Record<string, unknown>; outcome: { status: string; fee: number | null; email: string | null; escalation: boolean; email_any_of?: string[] } };
  borderline: boolean;
  note: string;
}

const cases = (JSON.parse(fs.readFileSync(path.join(process.cwd(), "fixtures/replies/replies.json"), "utf8")) as { cases: Case[] }).cases;
const cfg = loadConfig();
if (!cfg.llm.apiKey) {
  console.error("OPENROUTER_API_KEY is not set (put it in .env.local). Nothing to evaluate.");
  process.exit(2);
}
const llm = new OpenRouterLLM(cfg.llm);

type Check = { field: string; ok: boolean; expected: unknown; got: unknown };

function fieldChecks(c: Case, got: Classification): Check[] {
  const e = c.expected.classification;
  const out: Check[] = [];
  const add = (field: string, ok: boolean, expected: unknown, actual: unknown) => out.push({ field, ok, expected, got: actual });
  // Fields that are null in the fixture are not checked (fixtures/README.md).
  if (typeof e.decision === "string") add("decision", got.decision === e.decision, e.decision, got.decision);
  if (typeof e.fee_amount === "number") add("fee_amount", got.fee_amount === e.fee_amount, e.fee_amount, got.fee_amount);
  for (const k of ["asks_exclusivity", "asks_ad_reuse", "opt_out", "is_auto_reply"] as const) add(k, got[k] === e[k], e[k], got[k]);
  if (typeof e.other_ask === "string" && e.other_ask !== "") add("other_ask", got.other_ask !== null, "(some request)", got.other_ask);
  if (e.other_ask === null && e.asks_exclusivity !== true && e.asks_ad_reuse !== true) add("other_ask_absent", got.other_ask === null, null, got.other_ask);
  return out;
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (i < items.length) {
        const idx = i++;
        results[idx] = await fn(items[idx]);
      }
    }),
  );
  return results;
}

async function main() {
  console.log(`Evaluating ${cases.length} cases with ${cfg.llm.model} via OpenRouter...\n`);
  const results = await pool(cases, 4, async (c) => {
    try {
      const cls = await llm.classify({ reply: c.reply, offered_fee: c.context.offered_fee });
      return { c, cls, error: null as string | null };
    } catch (e) {
      return { c, cls: null, error: e instanceof Error ? e.message : String(e) };
    }
  });

  const perField = new Map<string, { ok: number; total: number }>();
  const failures: string[] = [];
  const invariantFailures: string[] = [];
  let strictTotal = 0;
  let strictAgree = 0;
  let outcomeOk = 0;
  let outcomeTotal = 0;

  for (const { c, cls, error } of results) {
    if (!cls) {
      failures.push(`${c.id}${c.borderline ? " (borderline)" : ""}: classifier error: ${error}`);
      if (!c.borderline) strictTotal++;
      continue;
    }
    const checks = fieldChecks(c, cls);
    for (const ch of checks) {
      if (c.borderline) continue;
      const s = perField.get(ch.field) ?? { ok: 0, total: 0 };
      s.total++;
      if (ch.ok) s.ok++;
      perField.set(ch.field, s);
    }
    const bad = checks.filter((x) => !x.ok);
    if (!c.borderline) {
      strictTotal++;
      if (bad.length === 0) strictAgree++;
    }
    if (bad.length > 0) failures.push(`${c.id}${c.borderline ? " (borderline)" : ""}: ${bad.map((b) => `${b.field} expected ${JSON.stringify(b.expected)} got ${JSON.stringify(b.got)}`).join("; ")}   | "${c.reply.slice(0, 70)}"`);

    // What the engine would do with the model's output, versus what the fixture expects.
    const inv = makeInvitation(
      { offered_fee: c.context.offered_fee, counter_sent: c.context.counter_sent ? 1 : 0, clarifications_sent: c.context.clarifications_sent > 0 ? 1 : 0 },
      { standard_fee: c.context.standard_fee, max_fee: c.context.max_fee },
    );
    const { invitation, actions } = decide(inv, cls, NOW, c.reply);
    if (invitation.confirmed_fee !== null && invitation.confirmed_fee > c.context.max_fee) invariantFailures.push(`${c.id}: CONFIRMED ABOVE MAX (${invitation.confirmed_fee})`);
    const exp = c.expected.outcome;
    const expStatus = exp.status === "AWAITING" || exp.status === "IGNORED" ? "AWAITING_REPLY" : exp.status;
    const kinds = actions.filter((a) => a.type === "email_creator").map((a) => (a as { kind: string }).kind);
    const allowed = exp.email_any_of ?? (exp.email === null ? [] : [exp.email]);
    const emailOk = allowed.length === 0 ? kinds.length === 0 : kinds.length === 1 && allowed.includes(kinds[0]);
    const ok = invitation.status === expStatus && invitation.confirmed_fee === exp.fee && emailOk && actions.some((a) => a.type === "email_escalation") === exp.escalation;
    if (!c.borderline) {
      outcomeTotal++;
      if (ok) outcomeOk++;
    }
    if (!ok) failures.push(`${c.id}${c.borderline ? " (borderline)" : ""}: OUTCOME ${invitation.status}/${invitation.confirmed_fee}/${kinds.join(",") || "no email"} but expected ${exp.status}/${exp.fee}/${allowed.join("|") || "no email"}`);
  }

  console.log("Per-field agreement (non-borderline cases):");
  for (const [field, s] of [...perField.entries()].sort()) console.log(`  ${field.padEnd(18)} ${String(s.ok).padStart(3)}/${String(s.total).padEnd(3)} ${((100 * s.ok) / s.total).toFixed(1)}%`);
  const pct = strictTotal === 0 ? 0 : (100 * strictAgree) / strictTotal;
  const outPct = outcomeTotal === 0 ? 0 : (100 * outcomeOk) / outcomeTotal;
  console.log(`\nAll checked fields agree: ${strictAgree}/${strictTotal} cases (${pct.toFixed(1)}%)`);
  console.log(`Engine outcome matches expected: ${outcomeOk}/${outcomeTotal} cases (${outPct.toFixed(1)}%)`);
  console.log(`Invariant failures (confirmed above max): ${invariantFailures.length}`);
  if (failures.length) console.log("\nDisagreements:\n" + failures.map((f) => "  - " + f).join("\n"));
  if (invariantFailures.length) console.log("\nINVARIANT FAILURES:\n" + invariantFailures.map((f) => "  - " + f).join("\n"));

  const fail = invariantFailures.length > 0 || pct < 95 || outPct < 95;
  console.log(fail ? "\nEVAL FAILED (need no invariant failures and >= 95% agreement)" : "\nEVAL PASSED");
  process.exit(fail ? 1 : 0);
}
void main();
