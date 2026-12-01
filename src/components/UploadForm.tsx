"use client";

import Link from "next/link";
import { useState } from "react";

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

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("file") as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      setOutcome({ kind: "error", message: "Choose the roster .xlsx file first." });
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
    <div className="card">
      <form onSubmit={submit}>
        <label htmlFor="file">Roster file (.xlsx with the sheets Creators and Invitations)</label>
        <div className="row">
          <input id="file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
          <button type="submit" disabled={busy}>{busy ? "Starting outreach..." : "Upload and start outreach"}</button>
        </div>
        <p className="muted small">
          Not sure of the format? <a href="/Glowleaf_Input_Template.xlsx">Download the template</a>.
        </p>
      </form>

      {outcome?.kind === "started" && (
        <div className="alert good" role="status">
          Outreach started: {outcome.emails_sent} of {outcome.invitations} offers sent.{" "}
          <Link href={`/runs/${outcome.run_id}`}>Open the run</Link>
          {outcome.warnings.length > 0 && (
            <ul className="errors">{outcome.warnings.map((w, i) => <li key={i}>Warning: {w.message}</li>)}</ul>
          )}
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
                {p.message} {where(p) && <span className="small">[{where(p)}]</span>}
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
