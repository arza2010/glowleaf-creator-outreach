// The only place that wires core + ports together (docs/03 "The orchestration loop").
//
// Shape of every mutation:
//   1. (no lock)  read the run, run the pure engine step once to learn what emails are needed,
//                 and ask the AI to draft them. Classify replies here too.
//   2. (run lock) re-read the run, run the SAME pure engine step again on fresh state, send the emails
//                 (an AI draft is used only if it still matches and passes the draft guard), save once.
// So the lock is never held while waiting for the AI, and a stale AI result can never be applied to new state.

import { randomBytes } from "node:crypto";
import { emptyReplyClassification } from "@/core/classification";
import { chooseParagraph } from "@/core/draft-guard";
import {
  addEvent,
  addRunEvent,
  applyReply,
  capMessageIds,
  checkCompletion,
  dueReplies,
  failPending,
  findInvitation,
  hasDueWork,
  markOfferFailed,
  markOfferSent,
  newRun,
  offerActions,
  queueReply,
  removePending,
  resendActions,
  tickRun,
} from "@/core/engine";
import { extractInviteTags, stripQuotedReply } from "@/core/inbound";
import { describeForCsv, parseUpload } from "@/core/roster-csv";
import { formatEscalation, formatRejectionNotice, formatSummary, SUMMARY_SUBJECT } from "@/core/summary";
import { assembleEmail, draftFacts, type EmailFacts } from "@/core/templates";
import { canonicalEmail, truncate } from "@/core/text";
import { validateRoster } from "@/core/validate";
import {
  isTerminal,
  type Action,
  type Classification,
  type CreatorEmailKind,
  type Invitation,
  type OutboxEmail,
  type Problem,
  type Run,
} from "@/core/types";
import type { AppConfig } from "@/lib/env";
import type { Clock } from "@/ports/clock";
import type { EmailPort, OutgoingEmail } from "@/ports/email";
import type { InboundMessage, InboundPort } from "@/ports/inbound";
import type { LLMPort } from "@/ports/llm";
import { LockTimeoutError, type Store } from "@/ports/store";

export interface Deps {
  store: Store;
  email: EmailPort;
  llm: LLMPort;
  clock: Clock;
  inbound: InboundPort | null;
  config: AppConfig;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

export interface ReplyInput {
  run_id?: string | null;
  invite_id?: string | null;
  body?: string | null;
  from?: string | null;
  message_id?: string | null;
  idempotencyKey?: string | null;
}

export interface TickInput {
  run_id?: string | null;
  advance_seconds?: number | null;
  /** Poll the mailbox even if it was polled a few seconds ago (explicit tick / cron). */
  force?: boolean;
}

type Step = (run: Run, now: Date) => { run: Run; actions: Action[] };

const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): ApiResult => ({ status, body: { status: "error", code, message, ...extra } });

async function pool<T, R>(items: T[], size: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

const draftKey = (a: { invite_id: string; kind: string; fee: number | null }) => `${a.invite_id}|${a.kind}|${a.fee}`;
const newId = (prefix: string, bytes = 6) => `${prefix}_${randomBytes(bytes).toString("hex")}`;
const todayOf = (now: Date) => now.toISOString().slice(0, 10);
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
}
const errText = (e: unknown) => truncate(e instanceof Error ? e.message : String(e), 200);

export function createServices(deps: Deps) {
  const { store, email, llm, clock, inbound, config } = deps;
  const cfg = config.engine;
  const brand = config.brand;
  let lastPollAt = 0;

  // ---------- facts and sending ----------

  const factsFor = (inv: Invitation, fee: number | null): EmailFacts => ({
    invite_id: inv.invite_id,
    creator_name: inv.creator.name,
    campaign: inv.campaign,
    deliverables: inv.deliverables,
    post_deadline: inv.post_deadline,
    fee,
  });

  /**
   * Ask the AI for each creator email in the plan. Never throws: a failed or slow draft just means "use the template".
   * The whole batch has a time budget, so AI drafting can never make an upload or a reply noticeably slow.
   */
  async function prepareDrafts(run: Run, actions: Action[]): Promise<Map<string, string>> {
    const drafts = new Map<string, string>();
    if (!config.llm.drafting || !llm.configured) return drafts;
    const wanted = actions.filter((a): a is Extract<Action, { type: "email_creator" }> => a.type === "email_creator");
    if (wanted.length === 0) return drafts;
    const work = pool(wanted, 8, async (a) => {
      const inv = findInvitation(run, a.invite_id);
      if (!inv) return;
      try {
        const text = await llm.draft({ kind: a.kind, facts: draftFacts(a.kind, factsFor(inv, a.fee), brand) });
        drafts.set(draftKey(a), text);
      } catch {
        /* template will be used */
      }
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, config.llm.draftBudgetMs)))]);
    clearTimeout(timer);
    return new Map(drafts); // whatever finished in time; late drafts are simply not used
  }

  interface Prepared {
    action: Action;
    out: OutgoingEmail;
    audience: "creator" | "manager";
    inviteId: string | null;
    draftSource?: "llm" | "template";
  }

  function prepare(run: Run, action: Action, drafts: Map<string, string>): Prepared | null {
    if (action.type === "resend_email") {
      const item = (run.resend_queue ?? []).find((r) => r.id === action.resend_id);
      if (!item) return null;
      return { action, audience: item.audience, inviteId: item.invite_id, out: { run_id: run.run_id, invite_id: item.invite_id, kind: item.kind, to: item.to, subject: item.subject, body: item.body } };
    }
    if (action.type === "email_creator") {
      const inv = findInvitation(run, action.invite_id);
      if (!inv) return null;
      const facts = factsFor(inv, action.fee);
      const chosen = chooseParagraph(action.kind, facts, drafts.get(draftKey(action)) ?? null, brand);
      const { subject, body } = assembleEmail(action.kind, facts, chosen.paragraph, brand);
      return { action, audience: "creator", inviteId: inv.invite_id, draftSource: chosen.source, out: { run_id: run.run_id, invite_id: inv.invite_id, kind: action.kind, to: inv.creator.email, subject, body } };
    }
    if (action.type === "email_escalation") {
      const inv = findInvitation(run, action.invite_id);
      if (!inv) return null;
      const { subject, body } = formatEscalation(inv, action.reasons, action.creator_message, brand);
      return { action, audience: "manager", inviteId: inv.invite_id, out: { run_id: run.run_id, invite_id: inv.invite_id, kind: "escalation", to: inv.manager_email, subject, body } };
    }
    if (action.type === "email_summary") {
      const rows = action.invite_ids.map((id) => findInvitation(run, id)).filter((i): i is Invitation => !!i);
      return { action, audience: "manager", inviteId: null, out: { run_id: run.run_id, invite_id: null, kind: "summary", to: action.manager_email, subject: SUMMARY_SUBJECT, body: formatSummary(rows) } };
    }
    return null;
  }

  const withoutResend = (run: Run, id: string): Run => ({ ...run, resend_queue: (run.resend_queue ?? []).filter((r) => r.id !== id) });

  /** Send a batch of actions, record the results on the run, and return any follow-up actions they caused. */
  async function perform(run: Run, actions: Action[], now: Date, drafts: Map<string, string>): Promise<{ run: Run; records: OutboxEmail[]; followUps: Action[] }> {
    const prepared = actions.map((a) => prepare(run, a, drafts));
    const optedOut = run.opted_out_emails;
    const results = await pool(prepared, 5, async (p) => {
      if (!p) return null;
      try {
        return await email.send(p.out, { audience: p.audience, optedOutEmails: optedOut, now });
      } catch (e) {
        // An adapter that throws must never lose the state change: record the failure as an errored email.
        return { record: { id: newId("em"), run_id: p.out.run_id, invite_id: p.out.invite_id, kind: p.out.kind, to: p.out.to, subject: p.out.subject, body: p.out.body, created_at: now.toISOString(), delivery: email.mode, provider_id: null, error: errText(e) } as OutboxEmail, blocked: null };
      }
    });

    let cur = run;
    const records: OutboxEmail[] = [];
    const followUps: Action[] = [];
    for (let i = 0; i < prepared.length; i++) {
      const p = prepared[i];
      const res = results[i];
      if (!p || !res) continue;
      if (res.blocked) {
        if (p.action.type === "resend_email") cur = withoutResend(cur, p.action.resend_id);
        cur = addRunEvent(cur, now, "email_blocked_opted_out", p.inviteId ?? undefined, `${p.out.kind} not sent: creator opted out`);
        continue;
      }
      const rec = res.record!;
      records.push(rec);
      cur = { ...cur, outbox: [...cur.outbox, rec].slice(-500) };
      if (p.action.type === "resend_email") {
        const item = (cur.resend_queue ?? []).find((r) => r.id === (p.action as { resend_id: string }).resend_id);
        if (item) {
          if (rec.error === null) {
            cur = withoutResend(cur, item.id);
            cur = addRunEvent(cur, now, "email_resent", item.invite_id ?? undefined, `${item.kind} to ${item.to} delivered on attempt ${item.attempts + 1}`);
          } else if (item.attempts + 1 >= cfg.maxDeliveryAttempts) {
            cur = withoutResend(cur, item.id);
            cur = addRunEvent(cur, now, "email_gave_up", item.invite_id ?? undefined, `${item.kind} to ${item.to} could not be delivered: ${rec.error}`);
          } else {
            cur = { ...cur, resend_queue: (cur.resend_queue ?? []).map((r) => (r.id === item.id ? { ...r, attempts: r.attempts + 1, next_attempt_at: new Date(now.getTime() + cfg.offerRetryDelayMs).toISOString() } : r)) };
          }
        }
        continue;
      }
      if (p.action.type === "email_creator" && p.draftSource === "template" && config.llm.drafting && drafts.has(draftKey(p.action))) {
        cur = addRunEvent(cur, now, "draft_rejected", p.inviteId ?? undefined, `${p.action.kind}: AI draft failed the guard, template used`);
      }
      if (p.action.type === "email_creator" && p.action.kind === "invitation") {
        if (rec.error === null) {
          cur = markOfferSent(cur, p.action.invite_id, now);
        } else {
          const f = markOfferFailed(cur, p.action.invite_id, rec.error, now, cfg);
          cur = f.run;
          followUps.push(...f.actions);
        }
      } else if (rec.error !== null) {
        // Keep the exact email so a later tick can send it again: a summary or escalation must not be lost to one SMTP hiccup.
        cur = {
          ...cur,
          resend_queue: [
            ...(cur.resend_queue ?? []),
            { id: newId("rs"), kind: p.out.kind, invite_id: p.inviteId, to: p.out.to, subject: p.out.subject, body: p.out.body, audience: p.audience, attempts: 1, next_attempt_at: new Date(now.getTime() + cfg.offerRetryDelayMs).toISOString() },
          ],
        };
        if (p.inviteId) {
          const inv = findInvitation(cur, p.inviteId);
          if (inv) cur = { ...cur, invitations: cur.invitations.map((x) => (x.invite_id === inv.invite_id ? addEvent(inv, now, "email_failed", `${rec.kind}: ${rec.error}`) : x)) };
        } else {
          cur = addRunEvent(cur, now, "email_failed", undefined, `${rec.kind} to ${rec.to}: ${rec.error}`);
        }
      }
    }
    return { run: cur, records, followUps };
  }

  /** Perform actions, then keep going while that causes more (failed offer -> escalation, last invite -> summary). */
  async function settle(run: Run, actions: Action[], now: Date, drafts: Map<string, string>) {
    let cur = run;
    let queue = actions;
    const records: OutboxEmail[] = [];
    for (let round = 0; round < 4; round++) {
      if (queue.length === 0) {
        const c = checkCompletion(cur, now);
        cur = c.run;
        queue = c.actions;
        if (queue.length === 0) break;
      }
      const r = await perform(cur, queue, now, drafts);
      cur = r.run;
      records.push(...r.records);
      queue = r.followUps;
    }
    return { run: cur, records };
  }

  /** The two-phase mutation described at the top of this file. */
  async function applyStep(runId: string, step: Step): Promise<{ before: Run; run: Run; records: OutboxEmail[] } | null> {
    let drafts = new Map<string, string>();
    const pre = await store.getRun(runId);
    if (!pre) return null;
    try {
      const plan = step(pre, await clock.now());
      drafts = await prepareDrafts(plan.run, plan.actions);
    } catch {
      /* drafting is optional; the real step below will surface any genuine error */
    }
    return store.withLock(`run:${runId}`, async () => {
      const before = await store.getRun(runId);
      if (!before) return null;
      const now = await clock.now();
      const planned = step(before, now);
      const settled = await settle(planned.run, planned.actions, now, drafts);
      const saved: Run = { ...settled.run, version: before.version + 1 };
      await store.saveRun(saved);
      // Index what was sent: the global mail log, and each Message-ID so a creator's reply (In-Reply-To) finds its invitation.
      for (const rec of settled.records) {
        await store.appendMail(rec);
        if (rec.provider_id && rec.run_id && rec.invite_id) await store.indexMessageId(rec.provider_id, rec.run_id, rec.invite_id);
      }
      return { before, run: saved, records: settled.records };
    }, { ttlMs: 60_000, waitMs: 30_000 }); // sends can be slow in live mode: the lock must outlive them
  }

  // ---------- upload ----------

  async function withIdempotency(key: string | null | undefined, scope: string, fn: () => Promise<ApiResult>): Promise<ApiResult> {
    const k = key?.trim();
    if (!k) return fn();
    const full = `${scope}:${k}`;
    return store.withLock(`idem:${full}`, async () => {
      const cached = (await store.getIdem(full)) as ApiResult | null;
      if (cached) return { status: cached.status, body: { ...cached.body, idempotent_replay: true } };
      const result = await fn();
      if (result.status < 500) await store.setIdem(full, result);
      return result;
    });
  }

  async function upload(bytes: Uint8Array, opts: { idempotencyKey?: string | null } = {}): Promise<ApiResult> {
    return withIdempotency(opts.idempotencyKey, "upload", () => uploadInner(bytes));
  }

  async function uploadInner(bytes: Uint8Array): Promise<ApiResult> {
    const now = await clock.now();
    const raw = await parseUpload(bytes);
    const checked = validateRoster(raw, todayOf(now));
    const v = raw.source === "csv" ? { ...checked, errors: describeForCsv(checked.errors), warnings: describeForCsv(checked.warnings) } : checked;

    if (v.errors.length > 0) {
      const notified = await notifyManagersOfRejection(v.manager_emails, v.errors, v.warnings, now);
      const tooBig = v.errors.some((e) => e.code === "FILE_TOO_LARGE");
      return {
        status: tooBig ? 413 : 422,
        body: { status: "rejected", run_id: null, emails_sent: 0, errors: v.errors, warnings: v.warnings, manager_notified: notified },
      };
    }
    const roster = v.roster!;

    // Other runs' timers are due-checked first (lazy tick), but never block an upload on a failure there.
    await tickAll({ limit: 30 }).catch(() => undefined);

    const runId = newId("run", 5);
    const run = newRun(runId, now, roster, v.warnings);
    await store.createRun(run);

    const result = await applyStep(runId, (r, now) => ({ run: r, actions: offerActions(r, cfg, now) }));
    const final = result?.run ?? run;
    const offers = (result?.records ?? []).filter((r) => r.kind === "invitation");
    const sent = offers.filter((r) => r.error === null).length;
    const errors = offers.filter((r) => r.error !== null).map((r) => ({ invite_id: r.invite_id, to: r.to, error: r.error }));
    return {
      status: 200,
      body: {
        status: "started",
        run_id: runId,
        invitations: final.invitations.length,
        warnings: v.warnings,
        emails_sent: sent,
        email_mode: email.mode,
        run_url: `/runs/${runId}`,
        invites: final.invitations.map((i) => ({ invite_id: i.invite_id, status: i.status })),
        ...(errors.length > 0 ? { delivery_errors: errors } : {}),
      },
    };
  }

  /** One `Roster upload rejected` notice per distinct manager address found. Nothing ever goes to creators. */
  async function notifyManagersOfRejection(managers: string[], errors: Problem[], warnings: Problem[], now: Date): Promise<string[]> {
    const sent: string[] = [];
    const { subject, body } = formatRejectionNotice(errors, warnings);
    for (const to of managers.slice(0, 5)) { // a bad file with hundreds of addresses must not turn into a mail storm
      try {
        const r = await email.send({ run_id: null, invite_id: null, kind: "rejection_notice", to, subject, body }, { audience: "manager", optedOutEmails: [], now });
        if (r.record) {
          await store.appendMail(r.record);
          if (r.record.error === null) sent.push(to);
        }
      } catch {
        /* the manager still gets the errors in the API response */
      }
    }
    return sent;
  }

  // ---------- replies ----------

  async function resolveRun(inviteId: string): Promise<Run | null> {
    const ids = await store.runIdsForInvite(inviteId);
    let firstMatch: Run | null = null;
    for (const id of ids) {
      const run = await store.getRun(id);
      if (!run || !findInvitation(run, inviteId)) continue;
      if (!run.complete) return run; // newest run that is not yet complete
      firstMatch ??= run; // otherwise the newest that contains it
    }
    return firstMatch;
  }

  const view = (run: Run, inviteId: string, records: OutboxEmail[], extra: Record<string, unknown> = {}) => {
    const inv = findInvitation(run, inviteId)!;
    return {
      run_id: run.run_id,
      invite_id: inv.invite_id,
      status: inv.status,
      confirmed_fee: inv.confirmed_fee,
      offered_fee: inv.offered_fee,
      counter_sent: inv.counter_sent,
      clarifications_sent: inv.clarifications_sent,
      reminders_sent: inv.reminders_sent,
      opted_out: inv.opted_out,
      escalation_reason: inv.escalation_reason,
      emails: records.map((r) => ({ id: r.id, kind: r.kind, to: r.to, subject: r.subject })),
      run_complete: run.complete,
      summary_sent: run.summary_sent,
      ...extra,
    };
  };

  async function reply(input: ReplyInput): Promise<ApiResult> {
    return withIdempotency(input.idempotencyKey, "reply", () => replyInner(input));
  }

  async function replyInner(input: ReplyInput): Promise<ApiResult> {
    const inviteId = (input.invite_id ?? "").toString().trim();
    if (inviteId === "") return fail(400, "INVALID_REQUEST", "invite_id is required, for example { \"invite_id\": \"INV-001\", \"body\": \"Yes!\" }.");
    const text = typeof input.body === "string" ? input.body : "";

    let run: Run | null;
    if (input.run_id) {
      run = await store.getRun(input.run_id);
      if (!run) return fail(404, "RUN_NOT_FOUND", `There is no run ${input.run_id}.`);
    } else {
      run = await resolveRun(inviteId);
      if (!run) return fail(404, "UNKNOWN_INVITE", `No run contains an invitation ${inviteId}. Upload a roster first.`);
    }
    if (!findInvitation(run, inviteId)) return fail(404, "UNKNOWN_INVITE", `Run ${run.run_id} has no invitation ${inviteId}.`);
    const runId = run.run_id;

    // Due timers go first: a creator who answers after being closed out as NO_RESPONSE is a late reply.
    await tickOne(runId).catch(() => undefined);
    run = (await store.getRun(runId)) ?? run;
    const inv = findInvitation(run, inviteId)!;
    const mid = input.message_id?.trim() || null;
    if (mid && run.processed_message_ids.includes(mid)) return { status: 200, body: view(run, inv.invite_id, [], { duplicate: true }) };

    // Classify OUTSIDE the lock. Empty replies and replies to closed invitations need no AI.
    let cls: Classification | null = null;
    let classifyError: string | null = null;
    if (text.trim() === "") {
      cls = emptyReplyClassification();
    } else if (isTerminal(inv.status)) {
      // Nothing can change for a closed invitation, but an opt-out in a late reply must still be remembered (spec 6).
      cls = emptyReplyClassification();
      try {
        const late = await llm.classify({ reply: text, offered_fee: inv.offered_fee });
        cls = { ...emptyReplyClassification(), opt_out: late.opt_out };
      } catch {
        /* the late reply is ignored either way */
      }
    } else {
      try {
        cls = await llm.classify({ reply: text, offered_fee: inv.offered_fee });
      } catch (e) {
        classifyError = errText(e); // never treated as "no": queued, retried, then escalated (spec 7.1)
      }
    }

    const pendingId = newId("pr");
    const wasTerminal = isTerminal(inv.status);
    const step: Step = (r, now) => {
      if (mid && r.processed_message_ids.includes(mid)) return { run: r, actions: [] };
      const marked: Run = mid ? { ...r, processed_message_ids: capMessageIds([...r.processed_message_ids, mid]) } : r;
      if (cls) return applyReply(marked, inv.invite_id, cls, now, text);
      return { run: queueReply(marked, { id: pendingId, invite_id: inv.invite_id, body: text, now, error: classifyError ?? "unknown" }, cfg), actions: [] };
    };
    let result;
    try {
      result = await applyStep(runId, step);
    } catch (e) {
      if (e instanceof LockTimeoutError) return fail(503, "BUSY", "The run is busy. Please retry in a moment.");
      throw e;
    }
    if (!result) return fail(404, "RUN_NOT_FOUND", `There is no run ${runId}.`);
    const extra: Record<string, unknown> = {};
    if (cls === null) extra.queued = true;
    if (wasTerminal || cls?.is_auto_reply) extra.ignored = true;
    if (cls && !wasTerminal && text.trim() !== "") extra.classification = { decision: cls.decision, fee_amount: cls.fee_amount, asks_exclusivity: cls.asks_exclusivity, asks_ad_reuse: cls.asks_ad_reuse, other_ask: cls.other_ask, opt_out: cls.opt_out, is_auto_reply: cls.is_auto_reply };
    return { status: 200, body: view(result.run, inv.invite_id, result.records, extra) };
  }

  // ---------- tick (timers, AI retries, mailbox) ----------

  interface TickChange {
    run_id: string;
    invite_id: string | null;
    change: string;
  }

  async function tickOne(runId: string, preloaded?: Run): Promise<{ changes: TickChange[]; emails: number } | null> {
    const run0 = preloaded ?? (await store.getRun(runId));
    if (!run0) return null;
    const now0 = await clock.now();
    if (!hasDueWork(run0, now0, cfg)) return { changes: [], emails: 0 };

    // Re-classify queued replies outside the lock.
    const outcomes = new Map<string, { cls: Classification } | { error: string }>();
    await pool(dueReplies(run0, now0), 3, async (p) => {
      const inv = findInvitation(run0, p.invite_id);
      if (!inv) return outcomes.set(p.id, { error: "invitation missing" });
      try {
        outcomes.set(p.id, { cls: await llm.classify({ reply: p.body, offered_fee: inv.offered_fee }) });
      } catch (e) {
        outcomes.set(p.id, { error: errText(e) });
      }
    });

    const step: Step = (run, now) => {
      let cur = run;
      const actions: Action[] = [];
      for (const p of dueReplies(cur, now)) {
        const o = outcomes.get(p.id);
        if (!o) continue; // became due after we classified: next tick
        if ("cls" in o) {
          cur = removePending(cur, p.id);
          const r = applyReply(cur, p.invite_id, o.cls, now, p.body);
          cur = r.run;
          actions.push(...r.actions);
        } else {
          const f = failPending(cur, p.id, o.error, now, cfg);
          cur = f.run;
          actions.push(...f.actions);
        }
      }
      actions.push(...offerActions(cur, cfg, now), ...resendActions(cur, now));
      const t = tickRun(cur, now, cfg);
      return { run: t.run, actions: [...actions, ...t.actions] };
    };
    const res = await applyStep(runId, step);
    if (!res) return null;

    const changes: TickChange[] = [];
    for (const inv of res.run.invitations) {
      const old = res.before.invitations.find((i) => i.invite_id === inv.invite_id);
      if (old && old.status !== inv.status) changes.push({ run_id: runId, invite_id: inv.invite_id, change: `${old.status} -> ${inv.status}` });
      else if (old && inv.reminders_sent > old.reminders_sent) changes.push({ run_id: runId, invite_id: inv.invite_id, change: "reminder sent" });
    }
    if (!res.before.summary_sent && res.run.summary_sent) changes.push({ run_id: runId, invite_id: null, change: "summary sent" });
    return { changes, emails: res.records.length };
  }

  /** The runs that still need attention, loaded in one batched read. Ids of runs that no longer exist are dropped. */
  async function loadActive(limit = 50): Promise<Run[]> {
    const ids = (await store.activeRunIds()).slice(0, limit);
    if (ids.length === 0) return [];
    const rows = await store.getRuns(ids);
    const runs: Run[] = [];
    await Promise.all(
      rows.map(async (r, i) => {
        if (r) runs.push(r);
        else await store.forgetActive(ids[i]).catch(() => undefined);
      }),
    );
    return runs;
  }

  async function tickAll(opts: { run_id?: string | null; limit?: number; runs?: Run[] } = {}) {
    const targets: { id: string; run?: Run }[] = opts.run_id ? [{ id: opts.run_id }] : (opts.runs ?? (await loadActive(opts.limit ?? 50))).map((r) => ({ id: r.run_id, run: r }));
    const changes: TickChange[] = [];
    let emails = 0;
    let checked = 0;
    const results = await pool(targets, 6, async ({ id, run }) => {
      try {
        return await tickOne(id, run);
      } catch (e) {
        if (!(e instanceof LockTimeoutError)) console.error(`tick ${id} failed: ${errText(e)}`);
        return null;
      }
    });
    for (const r of results) {
      if (!r) continue;
      checked++;
      changes.push(...r.changes);
      emails += r.emails;
    }
    return { checked, changes, emails };
  }

  async function tick(input: TickInput = {}): Promise<ApiResult> {
    const body: Record<string, unknown> = {};
    const adv = Number(input.advance_seconds);
    if (input.advance_seconds !== undefined && input.advance_seconds !== null) {
      if (config.testControls && Number.isFinite(adv) && adv > 0) {
        await clock.advance(adv);
        body.advanced_seconds = adv;
      } else {
        body.advance_ignored = config.testControls ? "advance_seconds must be a positive number" : "test controls are off (ENABLE_TEST_CONTROLS is not true)";
      }
    }
    if (input.run_id && !(await store.getRun(input.run_id))) return fail(404, "RUN_NOT_FOUND", `There is no run ${input.run_id}.`);
    // Idle fast path: with nothing open, a tick costs two Redis commands (the clock offset and the open-run list),
    // so a pinger every minute stays far inside Upstash's free 500K commands a month.
    const runs = input.run_id ? undefined : await loadActive(50);
    if (runs && runs.length === 0) {
      return { status: 200, body: { status: "ok", now: (await clock.now()).toISOString(), runs_checked: 0, emails_sent: 0, changes: [], inbound: inbound && config.email.pollInbox ? { checked: 0, handled: 0, note: "no open invitations" } : null, ...body } };
    }
    const inboundResult = await pollInbox({ force: input.force ?? true, runs });
    const t = await tickAll({ run_id: input.run_id, runs });
    return { status: 200, body: { status: "ok", now: (await clock.now()).toISOString(), runs_checked: t.checked, emails_sent: t.emails, changes: t.changes, inbound: inboundResult, ...body } };
  }

  // ---------- inbound email ----------

  /** Find which run and invitation an incoming email answers. Never guesses between creators. */
  async function routeInbound(msg: InboundMessage): Promise<{ run_id: string; invite_id: string } | null> {
    const from = canonicalEmail(msg.from);
    const owns = (run: Run | null, inviteId: string) => {
      const inv = run ? findInvitation(run, inviteId) : undefined;
      return !!inv && canonicalEmail(inv.creator.email) === from;
    };

    // 1. The reply names an email we sent (In-Reply-To / References).
    for (const id of [msg.in_reply_to, ...[...msg.references].reverse()]) {
      if (!id) continue;
      const hit = await store.lookupMessageId(id);
      if (hit && owns(await store.getRun(hit.run_id), hit.invite_id)) return hit;
    }
    // 2. The subject carries [INV-xxx] and the sender is that invitation's creator.
    for (const tag of extractInviteTags(msg.subject)) {
      let fallback: { run_id: string; invite_id: string } | null = null;
      for (const runId of await store.runIdsForInvite(tag)) {
        const run = await store.getRun(runId);
        if (!run || !owns(run, tag)) continue;
        const inv = findInvitation(run, tag)!;
        if (!run.complete && !isTerminal(inv.status)) return { run_id: runId, invite_id: inv.invite_id };
        fallback ??= { run_id: runId, invite_id: inv.invite_id };
      }
      if (fallback) return fallback;
    }
    // 3. No usable subject: only if this sender has exactly one open invitation.
    const open: { run_id: string; invite_id: string }[] = [];
    for (const run of await loadActive(50)) {
      for (const inv of run.invitations) if (!isTerminal(inv.status) && canonicalEmail(inv.creator.email) === from) open.push({ run_id: run.run_id, invite_id: inv.invite_id });
    }
    return open.length === 1 ? open[0] : null;
  }

  /** One incoming email: route it, cut away quoted history, and process it as a reply. Throws only on a server fault. */
  async function processInbound(msg: InboundMessage): Promise<{ handled: true; run_id: string; invite_id: string } | { handled: false; reason: string }> {
    if (msg.automated) return { handled: false, reason: "automated mail (bounce, auto-responder, or a copy of our own mail)" };
    const route = await routeInbound(msg);
    if (!route) return { handled: false, reason: "no matching invitation" };
    if (msg.date) {
      // Mail written before this run existed cannot be an answer to it (old thread, wiped store, earlier deployment).
      // Run times may include the test-control clock offset, so compare against the run's real-time start.
      const run = await store.getRun(route.run_id);
      const offsetMs = (await store.getClockOffset()) * 1000;
      if (run && msg.date.getTime() < Date.parse(run.created_at) - Math.max(offsetMs, 0) - 5 * 60_000) return { handled: false, reason: "dated before this run started" };
    }
    const res = await replyInner({ run_id: route.run_id, invite_id: route.invite_id, body: stripQuotedReply(msg.text), from: msg.from, message_id: msg.message_id ?? (msg.uid > 0 ? `uid:${msg.uid}` : null) });
    if (res.status >= 500) throw new Error(`could not process mail from ${msg.from}: ${String(res.body.message)}`);
    if (msg.message_id) await store.markInboundSeen(msg.message_id);
    return { handled: true, ...route };
  }

  async function pollInbox(opts: { force?: boolean; runs?: Run[] } = {}): Promise<Record<string, unknown> | null> {
    if (!inbound || !config.email.pollInbox) return null;
    const nowMs = Date.now();
    if (!opts.force && nowMs - lastPollAt < config.email.pollThrottleMs) return { skipped: "polled recently" };
    try {
      // Look before locking: with no open invitation there is nothing to read, so no lock and no mailbox connection.
      const runs = opts.runs ?? (await loadActive(50));
      const creatorEmails = new Set(runs.flatMap((r) => r.invitations.filter((i) => !isTerminal(i.status)).map((i) => canonicalEmail(i.creator.email))));
      if (creatorEmails.size === 0) return { checked: 0, handled: 0, note: "no open invitations" };
      return await store.withLock(
        "inbound-poll",
        async () => {
          lastPollAt = Date.now();
          const oldest = Math.min(...runs.map((r) => Date.parse(r.created_at)));
          const budgetMs = opts.force ? 25_000 : config.email.pollBudgetMs;
          const poll = await withTimeout(
            inbound.poll({
              cursor: await store.getInboundCursor(),
              sinceDate: new Date(oldest - 10 * 60_000),
              isInteresting: (from) => creatorEmails.has(canonicalEmail(from)),
              limit: 30,
              deadline: Date.now() + budgetMs,
            }),
            budgetMs + 4_000,
            "mailbox poll took too long",
          );
          let handled = 0;
          const ignored: string[] = [];
          for (const msg of poll.messages) {
            const out = await processInbound(msg);
            if (out.handled) handled++;
            else ignored.push(`${msg.from}: ${out.reason}`);
          }
          if (poll.cursor) await store.setInboundCursor(poll.cursor); // only after every message was handled
          return { checked: poll.messages.length, handled, ignored };
        },
        { waitMs: 0, ttlMs: 60_000 },
      );
    } catch (e) {
      if (e instanceof LockTimeoutError) return { skipped: "another poll is running" };
      console.error(`inbox poll failed: ${errText(e)}`);
      return { error: errText(e) };
    }
  }

  // ---------- reading state ----------

  async function getRun(runId: string): Promise<ApiResult> {
    await tickOne(runId).catch(() => undefined);
    await pollInbox().catch(() => undefined);
    const run = await store.getRun(runId);
    if (!run) return fail(404, "RUN_NOT_FOUND", `There is no run ${runId}.`);
    return { status: 200, body: run as unknown as Record<string, unknown> };
  }

  async function listRuns(limit = 20): Promise<ApiResult> {
    const active = await loadActive(30).catch(() => [] as Run[]);
    await tickAll({ runs: active }).catch(() => undefined);
    await pollInbox({ runs: active }).catch(() => undefined);
    return { status: 200, body: { runs: await recentRuns(limit) } };
  }

  /** The newest runs exactly as stored. No timers, no mailbox: for pages that must load instantly. */
  async function recentRuns(limit = 10): Promise<Run[]> {
    const ids = await store.recentRunIds(Math.min(Math.max(limit, 1), 50));
    return (await store.getRuns(ids)).filter((r): r is Run => !!r); // one batched read
  }

  async function outbox(runId: string, inviteId?: string | null): Promise<ApiResult> {
    const run = await store.getRun(runId);
    if (!run) return fail(404, "RUN_NOT_FOUND", `There is no run ${runId}.`);
    const key = inviteId?.trim().toUpperCase();
    const emails = key ? run.outbox.filter((e) => e.invite_id?.toUpperCase() === key) : run.outbox;
    return { status: 200, body: { run_id: runId, emails } };
  }

  async function mailLog(limit = 100): Promise<ApiResult> {
    return { status: 200, body: { emails: await store.recentMail(Math.min(Math.max(limit, 1), 300)) } };
  }

  async function health(): Promise<ApiResult> {
    const warnings: string[] = [];
    if (config.email.requested === "live" && config.email.mode !== "live") warnings.push("EMAIL_MODE=live but the mailbox login is incomplete (MAIL_USER plus MAIL_APP_PASSWORD, or MAIL_USER plus GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN): emails are only recorded in the outbox.");
    if (store.kind === "memory" && process.env.VERCEL) warnings.push("Using the in-memory store on Vercel: state will be lost between requests. Add the Upstash Redis integration.");
    if (llm.mode === "openrouter" && !llm.configured) warnings.push("OPENROUTER_API_KEY is missing: replies cannot be read and will be escalated to the manager.");
    return {
      status: 200,
      body: {
        ok: true,
        version: config.version,
        store: store.kind,
        email_mode: email.mode,
        mail_auth: email.mode === "live" ? config.email.auth : null,
        inbound: inbound && config.email.pollInbox ? inbound.mode : "off",
        llm: llm.mode === "fake" ? "fake" : llm.configured ? "configured" : "missing",
        test_controls: config.testControls,
        timers: { reminder_after_min: cfg.reminderAfterMs / 60_000, final_wait_after_reminder_min: cfg.finalWaitAfterReminderMs / 60_000 },
        ...(warnings.length > 0 ? { warnings } : {}),
      },
    };
  }

  return { upload, reply, tick, tickAll, pollInbox, routeInbound, processInbound, getRun, listRuns, recentRuns, outbox, mailLog, health, store, clock, config };
}

export type Services = ReturnType<typeof createServices>;
export type { CreatorEmailKind };
