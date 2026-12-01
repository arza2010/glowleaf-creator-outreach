// The shape the AI classifier must return (mirrors prompts/classification.schema.json). Pure.
// Every AI output goes through this schema before code looks at it (spec section 7).

import { z } from "zod";
import type { Classification } from "./types";

export const ClassificationSchema = z.object({
  decision: z.enum(["accept", "propose_fee", "decline", "unclear"]),
  fee_amount: z.number().finite().nullable(),
  asks_exclusivity: z.boolean(),
  asks_ad_reuse: z.boolean(),
  other_ask: z.string().nullable(),
  opt_out: z.boolean(),
  is_auto_reply: z.boolean(),
  // Long reasoning is trimmed rather than rejected: it is only a debugging note.
  reasoning_short: z.string().transform((s) => s.slice(0, 240)),
});

export type ParsedClassification = z.infer<typeof ClassificationSchema>;

/** Validate unknown data. Returns the classification or a short reason it is invalid. */
export function parseClassification(data: unknown): { ok: true; value: Classification } | { ok: false; error: string } {
  const r = ClassificationSchema.safeParse(data);
  if (r.success) {
    const v = r.data;
    return { ok: true, value: { ...v, other_ask: v.other_ask === null || v.other_ask.trim() === "" ? null : v.other_ask.trim().slice(0, 200) } };
  }
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ").slice(0, 300) };
}

/** What we use for an empty reply: unclear, no flags. No AI call is needed. */
export function emptyReplyClassification(): Classification {
  return {
    decision: "unclear",
    fee_amount: null,
    asks_exclusivity: false,
    asks_ad_reuse: false,
    other_ask: null,
    opt_out: false,
    is_auto_reply: false,
    reasoning_short: "Empty reply.",
  };
}
