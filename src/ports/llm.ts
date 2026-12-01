// LLMPort: the two AI jobs (spec section 7). The model only reads and writes; code decides.

import type { Classification, CreatorEmailKind } from "@/core/types";

export type LlmErrorKind = "not_configured" | "timeout" | "http" | "network" | "invalid";

/** Any AI failure. The caller must never treat it as "no": queue, retry, then escalate (spec 7.1). */
export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export interface ClassifyInput {
  reply: string;
  /** The fee currently on offer. The model is never given max_fee or standard_fee. */
  offered_fee: number;
}

export interface DraftInput {
  kind: CreatorEmailKind;
  /** Facts for this one email, already formatted (see core/templates draftFacts). */
  facts: Record<string, string>;
}

export interface LLMPort {
  readonly mode: "openrouter" | "fake";
  readonly configured: boolean;
  /** Returns a schema-valid classification or throws LlmError. */
  classify(input: ClassifyInput): Promise<Classification>;
  /** Returns the model's paragraph (unvalidated: the draft guard checks it) or throws LlmError. */
  draft(input: DraftInput): Promise<string>;
}
