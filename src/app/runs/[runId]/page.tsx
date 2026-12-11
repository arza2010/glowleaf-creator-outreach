import Link from "next/link";
import { notFound } from "next/navigation";
import Confetti from "@/components/Confetti";
import CountUp from "@/components/CountUp";
import { AutoRefresh, TestControls } from "@/components/RunControls";
import Ring from "@/components/Ring";
import { getServices } from "@/lib/container";
import { formatMoney } from "@/core/money";
import { lastCreatorReply, runActivity } from "@/core/thread";
import { isTerminal, type Invitation, type Run } from "@/core/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "UTC", hour12: false });

const COLUMNS: { title: string; color: string; statuses: string[] }[] = [
  { title: "In flight", color: "#00f0ff", statuses: ["PENDING_SEND", "AWAITING_REPLY"] },
  { title: "Confirmed", color: "#b6ff3b", statuses: ["CONFIRMED"] },
  { title: "Escalated", color: "#ffb800", statuses: ["ESCALATED"] },
  { title: "Declined", color: "#ff3b6b", statuses: ["DECLINED"] },
  { title: "No response", color: "#8b5cf6", statuses: ["NO_RESPONSE"] },
];

function CreatorCard({ inv, runId, color, currency, index, pending }: { inv: Invitation; runId: string; color: string; currency: string; index: number; pending: boolean }) {
  const said = lastCreatorReply(inv);
  return (
    <Link href={`/runs/${runId}/${inv.invite_id}`} className="cr" id={`card-${inv.invite_id}`} style={{ ["--c" as string]: color, animationDelay: `${index * 50}ms` }}>
      <div className="id">{inv.invite_id}</div>
      <div className="name">{inv.creator.name ?? "(no name)"}</div>
      <div className="mail">{inv.creator.email}</div>
      <div className="fee">
        {inv.status === "CONFIRMED" && inv.confirmed_fee !== null ? formatMoney(inv.confirmed_fee, currency) : <>{formatMoney(inv.offered_fee, currency)} <small>on offer</small></>}
      </div>
      <div className="meters" aria-label="Counters">
        <i className={inv.counter_sent ? "hit" : ""}>COUNTER {inv.counter_sent}</i>
        <i className={inv.clarifications_sent ? "hit" : ""}>CLARIF {inv.clarifications_sent}</i>
        <i className={inv.reminders_sent ? "hit" : ""}>REMIND {inv.reminders_sent}</i>
      </div>
      {inv.opted_out && <div className="note">opted out: never emailed again</div>}
      {inv.escalation_reason && <div className="note">needs the manager: {inv.escalation_reason}</div>}
      {pending && <div className="note">reply waiting for the AI to read it</div>}
      {said && <div className="said">&ldquo;{said.length > 110 ? said.slice(0, 110) + "\u2026" : said}&rdquo;</div>}
      <div className="open">Open conversation &rarr;</div>
    </Link>
  );
}

export default async function RunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const svc = getServices();
  const res = await svc.getRun(runId); // runs due timers and polls the mailbox first
  if (res.status !== 200) notFound();
  const run = res.body as unknown as Run;
  const currency = svc.config.brand.currency;

  const resolved = run.invitations.filter((i) => isTerminal(i.status)).length;
  const count = (statuses: string[]) => run.invitations.filter((i) => statuses.includes(i.status)).length;
  const pendingFor = new Set(run.pending_replies.map((p) => p.invite_id));
  const summaries = run.outbox.filter((e) => e.kind === "summary" && e.error === null);
  const escalated = run.invitations.filter((i) => i.status === "ESCALATED");
  const failedMail = run.outbox.filter((e) => e.error !== null).length;

  const timeline = [
    ...run.events.map((e) => ({ at: e.at, who: e.invite_id ?? "run", type: e.type, text: `${e.type}${e.detail ? `: ${e.detail}` : ""}` })),
    ...run.invitations.flatMap((i) => i.events.map((e) => ({ at: e.at, who: i.invite_id, type: e.type, text: `${e.type}${e.detail ? `: ${e.detail}` : ""}` }))),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const act = runActivity(run);
  const activity = [
    { k: "Emails sent to creators", n: act.emails_to_creators, c: "#00f0ff" },
    { k: "Replies received", n: act.replies_received, c: "#ff2bd6" },
    { k: "Counter-offers sent", n: act.counter_offers, c: "#8b5cf6" },
    { k: "Negotiating now", n: act.negotiating_now, c: "#ffb800" },
    { k: "Clarifications asked", n: act.clarifications, c: "#8b5cf6" },
    { k: "Reminders sent", n: act.reminders, c: "#8b5cf6" },
    { k: "Sent to the manager", n: act.escalations, c: "#ffb800" },
  ];

  const tiles = [
    { k: "Confirmed", n: count(["CONFIRMED"]), c: "#b6ff3b" },
    { k: "In flight", n: count(["PENDING_SEND", "AWAITING_REPLY"]), c: "#00f0ff" },
    { k: "Escalated", n: count(["ESCALATED"]), c: "#ffb800" },
    { k: "Declined", n: count(["DECLINED"]), c: "#ff3b6b" },
    { k: "No response", n: count(["NO_RESPONSE"]), c: "#8b5cf6" },
    { k: "Emails sent", n: run.outbox.length, c: "#ff2bd6" },
  ];

  return (
    <>
      <AutoRefresh active={!run.complete} />
      {run.complete && <Confetti />}
      <p className="small"><Link href="/runs">&larr; Dashboard</Link></p>
      <p className="eyebrow">{"// mission control"}</p>
      <h1>Run <span className="grad">{run.run_id}</span></h1>
      <div className="row" style={{ marginBottom: 18 }}>
        {run.complete ? <span className="badge CONFIRMED">complete</span> : <span className="badge AWAITING_REPLY">in progress</span>}
        <span className="muted small">started {new Date(run.created_at).toLocaleString("en-GB", { timeZone: "UTC" })} UTC</span>
        <span className="muted small">summary {run.summary_sent ? "sent" : "not sent yet"}</span>
        {failedMail > 0 && <span className="badge DECLINED">{failedMail} delivery error{failedMail === 1 ? "" : "s"}</span>}
      </div>

      <div className="card glow">
        <div className="row" style={{ gap: 22, alignItems: "center" }}>
          <Ring value={resolved} total={run.invitations.length} />
          <div className="stats">
            {tiles.map((t) => (
              <div className="stat" key={t.k} style={{ ["--c" as string]: t.c }}>
                <div className="n"><CountUp value={t.n} /></div>
                <div className="k">{t.k}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <h2>Activity</h2>
      <p className="muted small" style={{ marginTop: -4 }}>What has gone out and what has come back for this roster. It updates by itself while the run is open.</p>
      <div className="stats act">
        {activity.map((t) => (
          <div className="stat" key={t.k} style={{ ["--c" as string]: t.c }}>
            <div className="n"><CountUp value={t.n} /></div>
            <div className="k">{t.k}</div>
          </div>
        ))}
      </div>
      {act.waiting_for_ai > 0 && <p className="small" style={{ color: "var(--amber)" }}>{act.waiting_for_ai} repl{act.waiting_for_ai === 1 ? "y is" : "ies are"} waiting for the AI to read. They are never treated as a no.</p>}

      {run.warnings.length > 0 && (
        <div className="alert warn">
          Warnings from the upload:
          <ul className="errors">{run.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </div>
      )}

      <div className="who-grid">
        <div className="card">
          <h3>The creator sees</h3>
          <p className="small muted" style={{ margin: 0 }}>Only emails: the invitation, a reminder, a counter-offer or a clarification if needed, and a confirmation once the deal is agreed. They never see this dashboard or the maximum fee.</p>
        </div>
        <div className="card">
          <h3>The manager sees</h3>
          <p className="small muted" style={{ margin: 0 }}>This dashboard, with a full conversation for every creator (click any card). By email: an <code>ESCALATION</code> email for anything unusual, and one <code>Creator outreach summary</code> when everyone is accounted for.</p>
        </div>
      </div>

      {escalated.length > 0 && (
        <div className="alert warn">
          <b>Needs the manager ({escalated.length}).</b> The creator was not answered; these are waiting for a human decision.
          <ul className="errors">
            {escalated.map((i) => (
              <li key={i.invite_id}>
                <Link href={`/runs/${run.run_id}/${i.invite_id}`}>{i.invite_id} {i.creator.name ?? ""}</Link>: {i.escalation_reason ?? "needs a decision"}
              </li>
            ))}
          </ul>
        </div>
      )}

      {summaries.length > 0 && (
        <>
          <h2>Final summary</h2>
          {summaries.map((s) => (
            <div className="card summary-card" key={s.id}>
              <div className="row small muted" style={{ marginBottom: 6 }}>
                <span className="kind summary">summary</span> to {s.to} &middot; subject <code>{s.subject}</code>
              </div>
              <pre>{s.body}</pre>
            </div>
          ))}
        </>
      )}

      <h2>Pipeline</h2>
      <p className="muted small" style={{ marginTop: -4 }}>Click a creator to read the whole conversation and see what happens next.</p>
      <div className="board">
        {COLUMNS.map((col) => {
          const items = run.invitations.filter((i) => col.statuses.includes(i.status));
          return (
            <div className="col" key={col.title} style={{ ["--c" as string]: col.color }}>
              <header>
                {col.title}
                <span className="count">{items.length}</span>
              </header>
              {items.map((inv, idx) => (
                <CreatorCard key={inv.invite_id} inv={inv} runId={run.run_id} color={col.color} currency={currency} index={idx} pending={pendingFor.has(inv.invite_id)} />
              ))}
            </div>
          );
        })}
      </div>

      {svc.config.testControls && (
        <>
          <h2>Console</h2>
          <TestControls runId={run.run_id} inviteIds={run.invitations.map((i) => i.invite_id)} />
        </>
      )}

      <h2>Live feed</h2>
      <div className="terminal">
        <div className="bar"><i /><i /><i /><b>glowleaf@outreach ~ events</b></div>
        <ul>
          {timeline.slice(-150).reverse().map((e, i) => (
            <li key={i} className={e.type}>
              <span className="t">{time(e.at)}</span>
              <span className="w">{e.who}</span>
              <span>{e.text}</span>
            </li>
          ))}
          <li className="cursor"><span className="t">&gt;</span></li>
        </ul>
      </div>

      <h2>Transmissions ({run.outbox.length} emails)</h2>
      <p className="muted small" style={{ marginTop: -4 }}>Every email the system sends is recorded here, whether or not real delivery is switched on.</p>
      <div className="card">
        {run.outbox.length === 0 && <p className="muted" style={{ margin: 0 }}>Nothing sent yet.</p>}
        {[...run.outbox].reverse().map((m) => (
          <details className="mail" key={m.id}>
            <summary>
              <span className={`kind ${m.kind}`}>{m.kind.replace(/_/g, " ")}</span>
              <span className="subj">{m.subject}</span>
              <span className="meta">to {m.to} &middot; {time(m.created_at)} UTC &middot; {m.delivery}</span>
              {m.error && <span className="badge DECLINED">delivery failed</span>}
            </summary>
            {m.error && <p className="small" style={{ color: "#ff9db4" }}>Error: {m.error}</p>}
            <pre>{m.body}</pre>
          </details>
        ))}
      </div>
    </>
  );
}
