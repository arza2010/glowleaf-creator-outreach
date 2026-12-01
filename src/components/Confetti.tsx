/** A short neon confetti burst, deterministic so server and client render the same markup. */
const COLORS = ["#00f0ff", "#ff2bd6", "#b6ff3b", "#ffb800", "#8b5cf6"];

export default function Confetti() {
  const pieces = Array.from({ length: 46 }, (_, i) => ({
    left: (i * 37) % 100,
    delay: ((i * 53) % 100) / 100,
    dur: 2.4 + ((i * 29) % 12) / 10,
    color: COLORS[i % COLORS.length],
    w: 6 + (i % 4) * 2,
  }));
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <i key={i} style={{ left: `${p.left}%`, background: p.color, width: p.w, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, boxShadow: `0 0 8px ${p.color}` }} />
      ))}
    </div>
  );
}
