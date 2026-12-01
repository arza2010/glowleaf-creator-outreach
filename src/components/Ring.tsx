/** A neon progress ring (server component: just SVG and CSS). */
export default function Ring({ value, total, size = 132 }: { value: number; total: number; size?: number }) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={`${value} of ${total} invitations resolved`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ ["--c" as string]: c }}>
        <defs>
          <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#00f0ff" />
            <stop offset="1" stopColor="#ff2bd6" />
          </linearGradient>
        </defs>
        <circle className="track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle className="bar" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
      </svg>
      <div className="label">
        {value}/{total}
        <small>RESOLVED</small>
      </div>
    </div>
  );
}
