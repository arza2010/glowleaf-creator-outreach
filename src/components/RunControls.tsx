"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Refreshes the page every few seconds while the run is still open, so replies and timers show up by themselves. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 6000);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}

/** Demo and test controls. Only rendered when ENABLE_TEST_CONTROLS=true. */
export function TestControls({ runId, inviteIds }: { runId: string; inviteIds: string[] }) {
  const router = useRouter();
  const [invite, setInvite] = useState(inviteIds[0] ?? "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function post(url: string, body: unknown) {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setNote(`${data.code ?? res.status}: ${data.message ?? "failed"}`);
      return data;
    } catch {
      setNote("Could not reach the server.");
      return null;
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  async function simulate(e: React.FormEvent) {
    e.preventDefault();
    const data = await post("/api/replies", { run_id: runId, invite_id: invite, body: text });
    if (data?.status && data.status !== "error") {
      setNote(`${data.invite_id}: ${data.status}${data.queued ? " (queued: the AI could not read it yet)" : ""}${data.ignored ? " (ignored)" : ""}${data.emails?.length ? `, ${data.emails.length} email(s) sent` : ""}`);
      setText("");
    }
  }

  async function advance(minutes: number) {
    const data = await post("/api/tick", { run_id: runId, advance_seconds: minutes * 60 });
    if (data?.status === "ok") setNote(`Time moved forward ${minutes} min. ${data.changes?.length ?? 0} change(s).`);
  }

  return (
    <div className="card glow">
      <h2 style={{ marginTop: 0 }}>Command console</h2>
      <p className="muted small">Test controls: simulate a creator reply or move time forward, so the whole flow can be shown without waiting hours. Enabled by ENABLE_TEST_CONTROLS.</p>
      <form onSubmit={simulate}>
        <div className="row">
          <div>
            <label htmlFor="invite">Invitation</label>
            <select id="invite" value={invite} onChange={(e) => setInvite(e.target.value)}>
              {inviteIds.map((id) => <option key={id}>{id}</option>)}
            </select>
          </div>
        </div>
        <label htmlFor="reply" style={{ marginTop: 10 }}>Simulate a creator reply</label>
        <textarea id="reply" value={text} onChange={(e) => setText(e.target.value)} placeholder='For example: "Can you do 12000? Then I am in."' />
        <div className="row" style={{ marginTop: 8 }}>
          <button type="submit" disabled={busy}>Send reply</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => advance(35)}>Advance time +35 min</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => advance(65)}>Advance time +65 min</button>
        </div>
      </form>
      {note && <p className="small" role="status">{note}</p>}
    </div>
  );
}
