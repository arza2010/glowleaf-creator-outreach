"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

interface Problem {
  code: string;
  sheet: string | null;
  row: number | null;
  field: string | null;
  message: string;
}

type Outcome =
  | { kind: "started"; run_id: string; invitations: number; emails_sent: number; warnings: Problem[]; delivery_errors?: { invite_id: string; to: string; error: string }[] }
  | { kind: "rejected"; errors: Problem[]; warnings: Problem[]; notified: string[] }
  | { kind: "error"; message: string };

export default function UploadForm() {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = input.current?.files?.[0];
    if (!file) {
      setOutcome({ kind: "error", message: "Choose the roster .xlsx or .csv file first." });
      return;
    }
    setBusy(true);
    setOutcome(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.status === "started") {
        setOutcome({ kind: "started", run_id: data.run_id, invitations: data.invitations, emails_sent: data.emails_sent, warnings: data.warnings ?? [], delivery_errors: data.delivery_errors });
        setTimeout(() => router.push(`/runs/${data.run_id}`), 1200); // send the manager straight to the run to watch it
      } else if (data?.errors) {
        setOutcome({ kind: "rejected", errors: data.errors, warnings: data.warnings ?? [], notified: data.manager_notified ?? [] });
      } else {
        setOutcome({ kind: "error", message: data?.message ?? `The server answered ${res.status}.` });
      }
    } catch {
      setOutcome({ kind: "error", message: "Could not reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  const where = (p: Problem) => [p.sheet, p.row ? `row ${p.row}` : null, p.field].filter(Boolean).join(", ");

  return (
    <div className="card glow">
      <form onSubmit={submit}>
        <label
          className={`dropzone ${over ? "over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (input.current && e.dataTransfer.files.length > 0) {
              input.current.files = e.dataTransfer.files;
              setFileName(e.dataTransfer.files[0].name);
            }
          }}
        >
          <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#00f0ff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 16V4M12 4l-4 4M12 4l4 4" />
            <path d="M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3" />
          </svg>
          <div className="big">{fileName ? <span className="file">{fileName}</span> : "Drop the roster here, or click to choose"}</div>
          <div className="muted small">.xlsx with the sheets Creators and Invitations, or a .csv with one row per invitation</div>
          <input ref={input} id="file" name="file" type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" aria-label="Roster file" onChange={(e) => setFileName(e.target.files?.[0]?.name ?? null)} />
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>{busy ? "Launching..." : "Upload and start outreach"}</button>
          <span className="muted small">
            Not sure of the format? Download the <a href="/Glowleaf_Input_Template.xlsx">Excel template</a> or the <a href="/Glowleaf_Input_Template.csv">CSV template</a>.
          </span>
        </div>
      </form>

      {outcome?.kind === "started" && (
        <div className="alert good" role="status">
          <strong>Outreach started:</strong> {outcome.emails_sent} of {outcome.invitations} offers sent. Taking you to the run now&hellip; <Link href={`/runs/${outcome.run_id}`}>Open it now &rarr;</Link>
          {outcome.warnings.length > 0 && <ul className="errors">{outcome.warnings.map((w, i) => <li key={i}>Warning: {w.message}</li>)}</ul>}
          {outcome.delivery_errors && outcome.delivery_errors.length > 0 && (
            <ul className="errors">{outcome.delivery_errors.slice(0, 5).map((d, i) => <li key={i}>Could not deliver to {d.to}: {d.error}. It will be retried.</li>)}</ul>
          )}
        </div>
      )}
      {outcome?.kind === "rejected" && (
        <div className="alert bad" role="alert">
          <strong>This file was rejected. Nothing was sent to any creator.</strong> Fix these {outcome.errors.length} problem{outcome.errors.length === 1 ? "" : "s"} and upload again:
          <ul className="errors">
            {outcome.errors.map((p, i) => (
              <li key={i}>
                {p.message} {where(p) && <span className="small muted">[{where(p)}]</span>}
              </li>
            ))}
          </ul>
          {outcome.notified.length > 0 && <p className="small">The same list was emailed to {outcome.notified.join(", ")}.</p>}
        </div>
      )}
      {outcome?.kind === "error" && <div className="alert bad" role="alert">{outcome.message}</div>}
    </div>
  );
}
