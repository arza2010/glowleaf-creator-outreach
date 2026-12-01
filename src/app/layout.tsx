import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glowleaf creator outreach",
  description: "Upload a creator roster, let the system run the outreach, and get one summary.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site">
          <div className="inner">
            <Link href="/" className="logo">Glowleaf outreach</Link>
            <nav>
              <Link href="/">Upload</Link>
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
