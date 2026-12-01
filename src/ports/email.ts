// EmailPort: the only way the app sends email (spec section 8).
// Two adapters share this base: Outbox (record only) and SMTP (record AND really send).
// Every email is always recorded. Opt-out is enforced HERE as the last line of defence [B9].

import { randomBytes } from "node:crypto";
import { normEmail, truncate } from "@/core/text";
import type { EmailKind, OutboxEmail } from "@/core/types";

export interface OutgoingEmail {
  run_id: string | null;
  invite_id: string | null;
  kind: EmailKind;
  to: string;
  subject: string;
  body: string;
}

export interface SendContext {
  audience: "creator" | "manager";
  /** Lower-case creator addresses that asked not to be emailed. Read fresh from the run at send time. */
  optedOutEmails: readonly string[];
  now: Date;
}

export interface SendResult {
  /** The outbox record, or null if the email was blocked and therefore never existed. */
  record: OutboxEmail | null;
  blocked: "opted_out" | null;
}

export interface EmailPort {
  readonly mode: "outbox" | "live";
  send(email: OutgoingEmail, ctx: SendContext): Promise<SendResult>;
}

export abstract class BaseEmailPort implements EmailPort {
  abstract readonly mode: "outbox" | "live";
  protected abstract readonly messageIdDomain: string;
  protected abstract deliver(email: OutgoingEmail, messageId: string): Promise<void>;
  protected retries = 0;

  async send(email: OutgoingEmail, ctx: SendContext): Promise<SendResult> {
    if (ctx.audience === "creator" && ctx.optedOutEmails.some((e) => e === normEmail(email.to))) {
      return { record: null, blocked: "opted_out" };
    }
    const id = `em_${randomBytes(6).toString("hex")}`;
    const messageId = `<${id}.${randomBytes(4).toString("hex")}@${this.messageIdDomain}>`;
    const record: OutboxEmail = {
      id,
      run_id: email.run_id,
      invite_id: email.invite_id,
      kind: email.kind,
      to: email.to,
      subject: email.subject,
      body: email.body,
      created_at: ctx.now.toISOString(),
      delivery: this.mode,
      provider_id: messageId,
      error: null,
    };
    let lastError: string | null = null;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        await this.deliver(email, messageId);
        lastError = null;
        break;
      } catch (e) {
        lastError = truncate(e instanceof Error ? e.message : String(e), 240);
        if (attempt < this.retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    record.error = lastError;
    return { record, blocked: null };
  }
}

/** Records only. Nothing leaves the app. The default, and what every automated test uses. */
export class OutboxEmailPort extends BaseEmailPort {
  readonly mode = "outbox" as const;
  protected readonly messageIdDomain = "outbox.local";
  protected async deliver(_email: OutgoingEmail, _messageId: string): Promise<void> {
    /* nothing to deliver: the record is the email */
  }
}
