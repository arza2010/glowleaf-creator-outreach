// Real inbound adapter: polls a Gmail / Google Workspace INBOX over IMAP (App Password).
// It never changes the mailbox: no flags are set and nothing is deleted. Progress is a UID cursor kept in the Store.

import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import { looksAutomated } from "@/core/inbound";
import type { AppConfig } from "@/lib/env";
import type { InboundMessage, InboundPort, PollOptions, PollResult } from "./inbound";

const refs = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? v.split(/\s+/) : []).filter(Boolean);

function headerText(parsed: ParsedMail, name: string): string | null {
  const v = parsed.headers.get(name);
  return typeof v === "string" ? v : null;
}

export class ImapInbound implements InboundPort {
  readonly mode = "imap" as const;
  constructor(private readonly cfg: AppConfig["email"]) {}

  async poll(opts: PollOptions): Promise<PollResult> {
    const client = new ImapFlow({
      host: this.cfg.imapHost,
      port: this.cfg.imapPort,
      secure: true,
      auth: { user: this.cfg.user ?? "", pass: this.cfg.appPassword ?? "" },
      logger: false,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
    // imapflow emits 'error' on dropped sockets; without a listener Node would crash the process.
    client.on("error", () => undefined);
    await client.connect();
    const messages: InboundMessage[] = [];
    let cursor = opts.cursor;
    try {
      const lock = await client.getMailboxLock("INBOX");
      try {
        const mailbox = client.mailbox;
        const validity = mailbox && typeof mailbox === "object" ? String(mailbox.uidValidity) : "0";
        if (cursor && cursor.uid_validity !== validity) cursor = null; // mailbox was rebuilt: start over
        const found =
          cursor === null
            ? await client.search({ since: opts.sinceDate }, { uid: true })
            : await client.search({ uid: `${cursor.uid + 1}:*` }, { uid: true });
        const uids = (found || []).filter((u) => cursor === null || u > cursor.uid).sort((a, b) => a - b);
        let highest = cursor?.uid ?? 0;

        // Cheap pass: sender only. Download the full message just for senders we care about.
        const wanted: number[] = [];
        for (const uid of uids.slice(0, 400)) {
          highest = Math.max(highest, uid);
          const env = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
          const from = env && env.envelope?.from?.[0]?.address?.toLowerCase();
          if (from && opts.isInteresting(from)) wanted.push(uid);
        }
        for (const uid of wanted.slice(0, opts.limit)) {
          const full = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (!full || !full.source) continue;
          const parsed = await simpleParser(full.source);
          const from = parsed.from?.value?.[0]?.address?.toLowerCase();
          if (!from) continue;
          messages.push({
            uid,
            message_id: parsed.messageId ?? null,
            in_reply_to: parsed.inReplyTo ?? null,
            references: refs(parsed.references),
            from,
            subject: parsed.subject ?? "",
            text: parsed.text ?? "",
            date: parsed.date ?? null,
            automated: looksAutomated({
              from,
              autoSubmitted: headerText(parsed, "auto-submitted"),
              precedence: headerText(parsed, "precedence"),
              xAutoreply: parsed.headers.has("x-autoreply") || parsed.headers.has("x-autorespond"),
            }),
          });
        }
        // If we hit the per-poll limit, only advance as far as the last message we handled.
        const lastHandled = wanted.length > opts.limit ? wanted[opts.limit - 1] : highest;
        cursor = { uid_validity: validity, uid: Math.max(cursor?.uid ?? 0, lastHandled) };
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => undefined);
    }
    return { messages, cursor };
  }
}
