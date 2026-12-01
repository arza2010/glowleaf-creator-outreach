import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card">
      <h1>Not found</h1>
      <p className="muted">There is nothing at this address, or the run no longer exists.</p>
      <Link href="/" className="btn">Back to upload</Link>
    </div>
  );
}
