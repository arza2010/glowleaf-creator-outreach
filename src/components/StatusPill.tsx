"use client";

import { useEffect, useState } from "react";

interface Health {
  ok: boolean;
  store?: string;
  email_mode?: string;
  inbound?: string;
  llm?: string;
}

/** Live system status in the header: refreshes every 20 s. */
export default function StatusPill() {
  const [h, setH] = useState<Health | "down" | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const data = (await res.json()) as Health;
        if (alive) setH(res.ok && data.ok ? data : "down");
      } catch {
        if (alive) setH("down");
      }
    };
    void load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (h === null) return <span className="pill"><span className="dot" />LINKING...</span>;
  if (h === "down") return <span className="pill bad" role="status"><span className="dot" />OFFLINE</span>;
  return (
    <span className="row" style={{ gap: 8 }} role="status" aria-label="System status">
      <span className="pill ok"><span className="dot" />SYSTEM ONLINE</span>
      <span className="chips">
        <span className="chip on">{h.store === "redis" ? "redis" : "memory"}</span>
        <span className={`chip ${h.email_mode === "live" ? "on" : ""}`}>mail {h.email_mode}</span>
        <span className={`chip ${h.llm === "configured" || h.llm === "fake" ? "on" : ""}`}>ai {h.llm === "configured" ? "ready" : h.llm}</span>
      </span>
    </span>
  );
}
