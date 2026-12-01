import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh, TestControls } from "@/components/RunControls";
import { getServices } from "@/lib/container";
import type { Run } from "@/core/types";
import { formatMoney } from "@/core/money";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "UTC", hour12: false }) + " UTC";

export default async function RunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  const svc = getServices();
  const res = await svc.getRun(runId); // runs due timers and polls the mailbox first
  if (res.status !== 200) notFound();
  const run = res.body as unknown as Run;
  const currency = svc.config.brand.currency;
  const counts = run.invitations.reduce<Record<string, number>>((m, i) => ({ ...m, [i.status]: (m[i.status] ?? 0) + 1 }), {});
  const timeline = [
    ...run.events.map((e) => ({ at: e.at, who: e.invite_id ?? "run", text: `${e.type}${e.detail ? `: ${e.detail}` : ""}` })),
    ...run.invitations.flatMap((i) => i.events.map((e) => ({ at: e.at, who: i.invite_id, text: `${e.type}${e.detail ? `: ${e.detail}` : ""}` }))),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <>
      <AutoRefresh active={!run.complete} />
      <p className="small"><Link href="/">&larr; All runs</Link></p>
      <h1>Run <code>{run.run_id}</code></h1>
      <div className="row">
        {run.complete ? <span className="badge CONFIRMED">complete</span> : <span className="badge AWAITING_REPLY">in progress</span>}
        <span className="muted small">started {new Date(run.created_at).toLocaleString("en-GB", { timeZone: "UTC" })} UTC</span>
        <span className="muted small">summary {run.summary_sent ? "sent" : "not sent yet"}</span>
      </div>
      <div className="stats">
        {Object.entries(counts).map(([s, n]) => <span key={s} className={`badge ${s}`}>{s.replace("_", " ")}: {n}</span>)}
      </div>

      {run.warnings.length > 0 && (
        <div className="alert warn">
          Warnings from the upload:
          <ul className="errors">{run.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </div>
      )}

      <h2>Invitations</h2>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr><th>Invite</th><th>Creator</th><th>Status</th><th>Fee</th><th>Counter</th><th>Clarif.</th><th>Reminder</th><th>Notes</th></tr>
          </thead>
          <tbody>
            {run.invitations.map((i) => (
              <tr key={i.invite_id}>
                <td><strong>{i.invite_id}</strong></td>
                <td>{i.creator.name ?? "(no name)"}<br /><span className="muted small">{i.creator.email}</span></td>
                <td><span className={`badge ${i.status}`}>{i.status}</span></td>
                <td>
                  {i.status === "CONFIRMED" && i.confirmed_fee !== null ? <strong>{formatMoney(i.confirmed_fee, currency)}</strong> : <span className="muted">on offer: {formatMoney(i.offered_fee, currency)}</span>}
                </td>
                <td>{i.counter_sent}</td>
                <td>{i.clarifications_sent}</td>
                <td>{i.reminders_sent}</td>
                <td className="small">
                  {i.opted_out && <div>opted out: never emailed again</div>}
                  {i.escalation_reason && <div>escalated: {i.escalation_reason}</div>}
                  {run.pending_replies.some((p) => p.invite_id === i.invite_id) && <div>reply waiting for the AI to read it</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {svc.config.testControls && <TestControls runId={run.run_id} inviteIds={run.invitations.map((i) => i.invite_id)} />}

      <h2>Outbox ({run.outbox.length} emails)</h2>
      <p className="muted small">Every email the system sends is recorded here, {svc.store.kind === "memory" ? "" : ""}whether or not real delivery is switched on.</p>
      <div className="card">
        {run.outbox.length === 0 && <p className="muted">Nothing sent yet.</p>}
        {[...run.outbox].reverse().map((m) => (
          <details className="mail" key={m.id}>
            <summary>
              <strong>{m.subject}</strong> <span className="muted small">to {m.to} &middot; {m.kind} &middot; {time(m.created_at)} &middot; {m.delivery}</span>
              {m.error && <span className="badge DECLINED" style={{ marginLeft: 8 }}>delivery failed</span>}
            </summary>
            {m.error && <p className="small" style={{ color: "var(--bad)" }}>Error: {m.error}</p>}
            <pre>{m.body}</pre>
          </details>
        ))}
      </div>

      <h2>Events</h2>
      <div className="card">
        <ul className="timeline">
          {timeline.slice(-150).reverse().map((e, i) => (
            <li key={i}><span className="muted">{time(e.at)}</span> <strong>{e.who}</strong> {e.text}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
