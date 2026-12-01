// Live email adapter: sends through a Gmail / Google Workspace mailbox over SMTP with an App Password.

import nodemailer, { type Transporter } from "nodemailer";
import type { AppConfig } from "@/lib/env";
import { BaseEmailPort, type OutgoingEmail } from "./email";

export class SmtpEmailPort extends BaseEmailPort {
  readonly mode = "live" as const;
  protected readonly messageIdDomain: string;
  protected retries = 2; // spec 8: retry twice, then record the error
  private transporter: Transporter | null = null;

  constructor(private readonly cfg: AppConfig["email"]) {
    super();
    this.messageIdDomain = (cfg.user ?? "").split("@")[1] || "glowleaf.local";
  }

  private transport(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: this.cfg.smtpHost,
        port: this.cfg.smtpPort,
        secure: this.cfg.smtpPort === 465,
        auth: { user: this.cfg.user ?? "", pass: this.cfg.appPassword ?? "" },
        pool: true,
        maxConnections: 5,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
    }
    return this.transporter;
  }

  protected async deliver(email: OutgoingEmail, messageId: string): Promise<void> {
    await this.transport().sendMail({
      from: { name: this.cfg.fromName, address: this.cfg.user ?? "" },
      to: email.to,
      subject: email.subject,
      text: email.body,
      messageId,
      // Marks our mail as ordinary person-to-person mail; not bulk. Replies come back to the same mailbox.
      headers: { "X-Glowleaf-Kind": email.kind },
    });
  }
}
