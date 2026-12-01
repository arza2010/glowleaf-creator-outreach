// InboundPort: reads creators' replies from the mailbox (owner requirement). Two adapters: IMAP (real) and memory (tests).

export interface InboundMessage {
  uid: number;
  message_id: string | null;
  in_reply_to: string | null;
  references: string[];
  from: string; // lower-case address
  subject: string;
  text: string; // plain-text body, quoted history NOT yet stripped
  date: Date | null;
  automated: boolean; // bounce, out-of-office header, bulk mail
}

export interface InboundCursor {
  uid_validity: string;
  uid: number;
}

export interface PollOptions {
  cursor: InboundCursor | null;
  /** First poll only: how far back to look. */
  sinceDate: Date;
  /** Only messages from addresses we care about are downloaded in full. */
  isInteresting: (fromAddress: string) => boolean;
  limit: number;
  /** Absolute time (ms since epoch) after which the poll must stop and return what it has. */
  deadline?: number;
}

export interface PollResult {
  messages: InboundMessage[];
  /** Advance to this only after every returned message has been handled. */
  cursor: InboundCursor | null;
}

export interface InboundPort {
  readonly mode: "imap" | "memory";
  poll(opts: PollOptions): Promise<PollResult>;
}

/** In-memory inbox for tests: push messages, poll like a real mailbox with a UID cursor. */
export class MemoryInbox implements InboundPort {
  readonly mode = "memory" as const;
  private msgs: InboundMessage[] = [];
  private nextUid = 1;
  failNext: Error | null = null;

  push(m: Partial<InboundMessage> & { from: string; subject: string; text: string }): InboundMessage {
    const msg: InboundMessage = {
      uid: this.nextUid++,
      message_id: `<in-${this.nextUid}@test>`,
      in_reply_to: null,
      references: [],
      date: null, // tests opt in to dates explicitly
      automated: false,
      ...m,
      from: m.from.toLowerCase(),
    };
    this.msgs.push(msg);
    return msg;
  }

  async poll(opts: PollOptions): Promise<PollResult> {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    const after = opts.cursor?.uid ?? 0;
    const fresh = this.msgs.filter((m) => m.uid > after);
    const last = fresh.length ? fresh[fresh.length - 1].uid : after;
    return {
      messages: fresh.filter((m) => opts.isInteresting(m.from)).slice(0, opts.limit),
      cursor: { uid_validity: "mem", uid: last },
    };
  }
}
