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

      <p style={{ marginBottom: 0 }}><Link href="/runs" className="btn secondary">Open the manager dashboard &rarr;</Link></p>

      <UploadForm />

      <h2>How it works</h2>
      <div className="steps">
        <div className="card"><span className="n">1</span><h3>Manager uploads a roster</h3><p className="small muted">An Excel file with creators and invitations. A bad file is rejected with every problem listed and nothing is sent.</p></div>
        <div className="card"><span className="n">2</span><h3>Creators get an email</h3><p className="small muted">Each one gets an offer by email and replies in their own inbox. The app reads the replies and answers: confirm, counter, or ask once for clarity.</p></div>
        <div className="card"><span className="n">3</span><h3>Manager follows along</h3><p className="small muted">Open a run to see every creator and click one to read the conversation. Unusual asks reach the manager by email. One summary is sent when all are done.</p></div>
      </div>

      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h2>Manager dashboard: recent runs</h2>
        <Link href="/runs">See all runs &rarr;</Link>
      </div>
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
