import type { Metadata, Viewport } from "next";
import Link from "next/link";
import StatusPill from "@/components/StatusPill";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glowleaf creator outreach",
  description: "Upload a creator roster, let the system run the outreach, and get one summary.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#05060f" };

function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#00f0ff" />
          <stop offset="1" stopColor="#ff2bd6" />
        </linearGradient>
      </defs>
      <path d="M16 3 C25 6 28 15 24 23 C21 28 14 30 8 27 C4 20 6 8 16 3 Z" fill="none" stroke="url(#lg)" strokeWidth="2" strokeLinejoin="round" />
      <path d="M9 25 C13 18 17 13 22 9" fill="none" stroke="url(#lg)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="bg-grid" aria-hidden="true" />
        <div className="bg-glow" aria-hidden="true" />
        <div className="bg-scan" aria-hidden="true" />
        <header className="site">
          <div className="inner">
            <Link href="/" className="logo">
              <Logo />
              <span>GLOWLEAF <span className="slash">{"//"}</span> OUTREACH</span>
            </Link>
            <StatusPill />
            <nav>
              <Link href="/">Upload</Link>
              <Link href="/runs">Dashboard</Link>
              <Link href="/docs">API docs</Link>
              {/* a plain link on purpose: this is an API endpoint, not a page */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/api/health">Health</a>
            </nav>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
