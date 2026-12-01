import Link from "next/link";
import UploadForm from "@/components/UploadForm";
import { getServices } from "@/lib/container";
import type { Run } from "@/core/types";

export const dynamic = "force-dynamic";

async function recentRuns(): Promise<Run[]> {
  try {
    return await getServices().recentRuns(10); // no timers, no mailbox: the home page must always load instantly
  } catch {
    return []; // the page must load even if the store is unreachable
  }
}

export default async function Home() {
  const runs = await recentRuns();
  return (
    <>
      <h1>Creator outreach, start to summary</h1>
      <p className="lead">
        Upload a campaign roster. Glowleaf emails each invited creator an offer, reads their replies, agrees fees up to each creator&apos;s approved maximum
        (never beyond), passes anything unusual to the manager, and sends one summary when everyone is accounted for.
      </p>
      <UploadForm />

      <h2>Recent runs</h2>
      {runs.length === 0 ? (
        <p className="muted">No runs yet. Upload a roster above.</p>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Run</th><th>Started</th><th>Invitations</th><th>Status</th></tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const done = r.invitations.filter((i) => ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.status)).length;
                return (
                  <tr key={r.run_id}>
                    <td><Link href={`/runs/${r.run_id}`}>{r.run_id}</Link></td>
                    <td className="small">{new Date(r.created_at).toLocaleString("en-GB", { timeZone: "UTC" })} UTC</td>
                    <td>{r.invitations.length}</td>
                    <td>{r.complete ? <span className="badge CONFIRMED">complete, summary sent</span> : <span className="badge AWAITING_REPLY">{done} of {r.invitations.length} resolved</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">Developers and test scripts: see the <Link href="/docs">API docs</Link>.</p>
    </>
  );
}
