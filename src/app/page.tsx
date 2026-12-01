import Link from "next/link";
import Ring from "@/components/Ring";
import UploadForm from "@/components/UploadForm";
import { getServices } from "@/lib/container";
import { isTerminal, type Run } from "@/core/types";

export const dynamic = "force-dynamic";

async function recentRuns(): Promise<Run[]> {
  try {
    return await getServices().recentRuns(9); // no timers, no mailbox: the home page must always load instantly
  } catch {
    return []; // the page must load even if the store is unreachable
  }
}

export default async function Home() {
  const runs = await recentRuns();
  return (
    <>
      <section className="hero">
        <p className="eyebrow">{"// autonomous creator outreach"}</p>
        <h1>
          From roster to summary,
          <br />
          <span className="grad">on autopilot.</span>
        </h1>
        <p className="lead">
          Upload a campaign roster. Glowleaf emails each invited creator an offer, reads their replies, agrees fees up to each creator&apos;s approved maximum
          (never beyond), passes anything unusual to the manager, and sends one summary when everyone is accounted for.
        </p>
        <div className="taglines">
          <span className="tag"><b>HARD CAP</b> enforced in code</span>
          <span className="tag"><b>AI</b> reads, code decides</span>
          <span className="tag"><b>1</b> summary, one line per invitation</span>
          <span className="tag"><b>0</b> emails to opted-out creators</span>
        </div>
      </section>

      <UploadForm />

      <h2>Recent runs</h2>
      {runs.length === 0 ? (
        <div className="card"><p className="muted" style={{ margin: 0 }}>No runs yet. Drop a roster above to launch the first one.</p></div>
      ) : (
        <div className="runs">
          {runs.map((r, i) => {
            const done = r.invitations.filter((inv) => isTerminal(inv.status)).length;
            return (
              <Link key={r.run_id} href={`/runs/${r.run_id}`} className="run-card" style={{ animationDelay: `${i * 60}ms` }}>
                <Ring value={done} total={r.invitations.length} size={74} />
                <div>
                  <div className="rid">{r.run_id}</div>
                  <div className="when">{new Date(r.created_at).toLocaleString("en-GB", { timeZone: "UTC" })} UTC</div>
                  <div style={{ marginTop: 6 }}>{r.complete ? <span className="badge CONFIRMED">complete</span> : <span className="badge AWAITING_REPLY">in progress</span>}</div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
      <p className="muted small" style={{ marginTop: 26 }}>Developers and test scripts: see the <Link href="/docs">API docs</Link>.</p>
    </>
  );
}
