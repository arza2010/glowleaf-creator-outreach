import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/RunControls";
import { getServices } from "@/lib/container";
import { formatMoney } from "@/core/money";
import { buildThread, nextStep } from "@/core/thread";
import { isTerminal, type Run } from "@/core/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const stamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "UTC", hour12: false, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " UTC";

const WHO: Record<string, string> = { us: "Glowleaf to creator", creator: "Creator", manager: "Glowleaf to manager", system: "System" };

export default async function ConversationPage({ params }: { params: Promise<{ runId: string; inviteId: string }> }) {
  const { runId, inviteId } = await params;
  const svc = getServices();
  const res = await svc.getRun(runId); // runs due timers and reads the mailbox first, so this is always current
  if (res.status !== 200) notFound();
  const run = res.body as unknown as Run;
  const inv = run.invitations.find((i) => i.invite_id === inviteId);
  if (!inv) notFound();

  const currency = svc.config.brand.currency;
  const thread = buildThread(run, inviteId);
  const pending = run.pending_replies.some((p) => p.invite_id === inviteId);
  const fee = inv.status === "CONFIRMED" && inv.confirmed_fee !== null ? inv.confirmed_fee : inv.offered_fee;

  return (
    <>
      <AutoRefresh active={!isTerminal(inv.status) || pending} />
      <p className="small">
        <Link href="/runs">Dashboard</Link> &rsaquo; <Link href={`/runs/${run.run_id}`}>{run.run_id}</Link> &rsaquo; {inv.invite_id}
      </p>
      <p className="eyebrow">{"// conversation"}</p>
      <h1>
        {inv.creator.name ?? "(no name)"} <span className="grad">{inv.invite_id}</span>
      </h1>

      <div className="card glow">
        <div className="row" style={{ gap: 14, alignItems: "center" }}>
          <span className={`badge ${inv.status}`}>{inv.status.replace(/_/g, " ")}</span>
          <span className="mono">{formatMoney(fee, currency)}</span>
          <span className="muted small">{inv.status === "CONFIRMED" ? "confirmed fee" : "currently on offer"}</span>
          <span className="muted small">{inv.creator.email}</span>
        </div>
        <p style={{ margin: "10px 0 0" }}>
          <b>{inv.campaign}</b> &middot; {inv.deliverables} &middot; post by {inv.post_deadline}
        </p>
        <p className="next">
          <b>What happens next:</b> {nextStep(inv, pending)}
        </p>
      </div>

      <h2>Conversation</h2>
      <p className="muted small" style={{ marginTop: -4 }}>
        This is the whole exchange for this creator, oldest first. The creator only ever sees the emails; this page is the manager&apos;s view of them.
      </p>
      <div className="thread">
        {thread.length === 0 && <p className="muted">Nothing yet.</p>}
        {thread.map((e, i) => (
          <div key={i} className={`bubble ${e.side} ${e.tone ?? ""}`}>
            <div className="who">
              <span>{WHO[e.side]}</span>
              <span className="tag2">{e.label}</span>
              <span className="when">{stamp(e.at)}</span>
              {e.failed && <span className="badge DECLINED">delivery failed</span>}
            </div>
            {e.subject && <div className="subject">{e.subject}</div>}
            {e.text && <pre>{e.text}</pre>}
          </div>
        ))}
      </div>
    </>
  );
}
