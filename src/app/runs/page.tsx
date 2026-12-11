import Link from "next/link";
import Ring from "@/components/Ring";
import { getServices } from "@/lib/container";
import { isTerminal, type Run } from "@/core/types";

export const dynamic = "force-dynamic";

async function runs(): Promise<Run[]> {
  try {
    return await getServices().recentRuns(30); // no timers, no mailbox: this list must always load instantly
  } catch {
    return [];
  }
}

const n = (r: Run, statuses: string[]) => r.invitations.filter((i) => statuses.includes(i.status)).length;

export default async function Dashboard() {
  const list = await runs();
  return (
    <>
      <p className="eyebrow">{"// manager dashboard"}</p>
      <h1>
        Your <span className="grad">runs</span>
      </h1>
      <p className="lead">
        Every roster you upload becomes a run. Open one to see each creator&apos;s status and read the conversation with them. Anything that needs you appears at the top of the run.
      </p>
      <p>
        <Link href="/" className="btn">Upload a new roster</Link>
        {list[0] && (
          <>
            {" "}
            <Link href={`/runs/${list[0].run_id}`} className="btn secondary">Open the latest run &rarr;</Link>
          </>
        )}
      </p>

      {list.length === 0 ? (
        <div className="card"><p className="muted" style={{ margin: 0 }}>No runs yet. <Link href="/">Upload a roster</Link> to start one.</p></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Run</th><th>Started (UTC)</th><th>Progress</th><th>Confirmed</th><th>In flight</th><th>Needs you</th><th>Other</th><th>Status</th></tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const done = r.invitations.filter((i) => isTerminal(i.status)).length;
                const confirmed = n(r, ["CONFIRMED"]);
                const flight = n(r, ["PENDING_SEND", "AWAITING_REPLY"]);
                const esc = n(r, ["ESCALATED"]);
                return (
                  <tr key={r.run_id} className="link-row">
                    <td><Link href={`/runs/${r.run_id}`}><b>{r.run_id}</b></Link></td>
                    <td className="small">{new Date(r.created_at).toLocaleString("en-GB", { timeZone: "UTC", hour12: false })}</td>
                    <td><Ring value={done} total={r.invitations.length} size={46} /></td>
                    <td>{confirmed}</td>
                    <td>{flight}</td>
                    <td>{esc > 0 ? <span className="badge ESCALATED">{esc} escalated</span> : 0}</td>
                    <td>{n(r, ["DECLINED", "NO_RESPONSE"])}</td>
                    <td>{r.complete ? <span className="badge CONFIRMED">complete</span> : <span className="badge AWAITING_REPLY">in progress</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
