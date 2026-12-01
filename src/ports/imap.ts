// Real inbound adapter: polls a Gmail / Google Workspace INBOX over IMAP (App Password).
// It never changes the mailbox: no flags are set and nothing is deleted. Progress is a UID cursor kept in the Store.

import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import { looksAutomated } from "@/core/inbound";
import type { AppConfig } from "@/lib/env";
import type { InboundMessage, InboundPort, PollOptions, PollResult } from "./inbound";
import { accessTokenProvider, imapAuth } from "./mail-auth";

const refs = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? v.split(/\s+/) : []).filter(Boolean);

function headerText(parsed: ParsedMail, name: string): string | null {
  const v = parsed.headers.get(name);
  return typeof v === "string" ? v : null;
}

export class ImapInbound implements InboundPort {
  readonly mode = "imap" as const;
  private readonly getToken: () => Promise<string>;
  constructor(private readonly cfg: AppConfig["email"]) {
    this.getToken = accessTokenProvider(cfg);
  }

  async poll(opts: PollOptions): Promise<PollResult> {
    const client = new ImapFlow({
      host: this.cfg.imapHost,
      port: this.cfg.imapPort,
      secure: true,
      auth: await imapAuth(this.cfg, this.getToken),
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

        // Cheap pass: senders only, in ONE batched command (not one round trip per message).
        const scanned = uids.slice(0, 200);
        const wanted: number[] = [];
        if (scanned.length > 0) {
          for await (const m of client.fetch(scanned.join(","), { envelope: true, uid: true }, { uid: true })) {
            const from = m.envelope?.from?.[0]?.address?.toLowerCase();
            if (from && opts.isInteresting(from)) wanted.push(m.uid);
          }
          wanted.sort((a, b) => a - b);
        }
        highest = scanned.length > 0 ? scanned[scanned.length - 1] : highest;
        // Download in full only the senders we care about, and stop when the time budget is used up.
        let handledCount = 0;
        for (const uid of wanted.slice(0, opts.limit)) {
          if (opts.deadline && Date.now() > opts.deadline) break;
          handledCount++;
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
              ours: parsed.headers.has("x-glowleaf-kind"),
            }),
          });
        }
        // Advance only as far as we actually handled: everything scanned if we finished, otherwise up to the last handled message.
        const finished = handledCount >= Math.min(wanted.length, opts.limit) && wanted.length <= opts.limit;
        const base = cursor?.uid ?? (uids.length > 0 ? uids[0] - 1 : null);
        const stopAt = finished ? highest : handledCount > 0 ? wanted[handledCount - 1] : base;
        // Nothing seen yet on a first poll: keep using the date-based search instead of pinning a cursor at 0.
        if (stopAt !== null && (cursor !== null || scanned.length > 0)) cursor = { uid_validity: validity, uid: Math.max(cursor?.uid ?? 0, stopAt) };
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => undefined);
    }
    return { messages, cursor };
  }
}
