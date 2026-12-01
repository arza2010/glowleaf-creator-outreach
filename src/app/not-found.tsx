import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card glow" style={{ textAlign: "center", padding: "48px 20px" }}>
      <p className="eyebrow">{"// signal lost"}</p>
      <h1 className="grad">404</h1>
      <p className="muted">There is nothing at this address, or the run no longer exists.</p>
      <Link href="/" className="btn">Back to launch</Link>
    </div>
  );
}
