// Builds the voiceover helpers from the recorded cues:
//   .demo/video/record.html          teleprompter: plays the silent video, shows each line at its cue, records your mic in sync
//   .demo/voiceover-script-timed.md  the same script with the time of every line
//   docs/voiceover-script.md         the script without times (safe to commit)
import fs from "node:fs";
import path from "node:path";
import { segments } from "./script";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, ".demo/video");
const data = JSON.parse(fs.readFileSync(path.join(OUT, "cues.json"), "utf8")) as { duration: number; cues: { id: string; title: string; start: number; end: number; lines: { text: string; start: number }[] }[] };

// Wording lives in script.ts: take the TEXT from there (so you can reword a line without re-recording)
// and keep the TIMES from the recording.
for (const c of data.cues) {
  const seg = segments.find((x) => x.id === c.id);
  if (!seg) continue;
  c.lines.forEach((l, k) => {
    if (seg.lines[k]) l.text = seg.lines[k].text;
  });
}

const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

// ---- timed script (local) ----
let timed = `# Voiceover script, timed to the recorded video (${mmss(data.duration)} long)\n\nRead each line when its time comes. The teleprompter page (\`npm run demo:record\`) shows them for you and records your voice in sync.\n`;
for (const c of data.cues) {
  timed += `\n## ${c.title}  (${mmss(c.start)} to ${mmss(c.end)})\n\n`;
  for (const l of c.lines) timed += `- **${mmss(l.start)}**  ${l.text}\n`;
}
fs.writeFileSync(path.join(ROOT, ".demo/voiceover-script-timed.md"), timed);

// ---- plain script (committed) ----
let plain = "# Voiceover script\n\nThis is what you say over the silent screen recording. Say it in your own words and your own pace; the wording below is a starting point, not a script to recite.\nTimes depend on each recording: run `npm run demo:video`, then open the teleprompter with `npm run demo:record`; it shows each line at its cue.\n";
segments.forEach((s, i) => {
  plain += `\n## ${i + 1}. ${s.title}\n\n`;
  for (const l of s.lines) plain += `- ${l.text}\n`;
});
fs.writeFileSync(path.join(ROOT, "docs/voiceover-script.md"), plain);

// ---- teleprompter page ----
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Glowleaf demo: record your voiceover</title>
<style>
  :root{color-scheme:dark}
  body{margin:0;background:#05060f;color:#e8ecff;font:16px/1.5 system-ui,sans-serif}
  #app{max-width:1000px;margin:0 auto;padding:16px}
  video{width:100%;border-radius:12px;border:1px solid #2a3560;background:#000}
  #status{font:600 13px ui-monospace,monospace;letter-spacing:1.5px;text-transform:uppercase;color:#8a93b8;margin:14px 0 8px}
  #status.rec{color:#ff3b6b}
  #cue{font-size:34px;line-height:1.3;font-weight:700;min-height:135px;padding:16px 18px;border-radius:14px;background:#0d1128;border:1px solid #00f0ff;box-shadow:0 0 30px -12px #00f0ff}
  #cuehead{font:700 12px ui-monospace,monospace;letter-spacing:2px;color:#ff2bd6;text-transform:uppercase;margin-bottom:6px}
  #next{color:#8a93b8;margin:10px 4px;min-height:44px;font-size:18px}
  #bar{height:6px;background:#1a2040;border-radius:3px;overflow:hidden;margin:8px 0 14px}#prog{display:block;height:100%;width:0;background:linear-gradient(90deg,#00f0ff,#ff2bd6)}
  #meter{height:10px;background:#1a2040;border-radius:5px;overflow:hidden;margin:6px 0 12px}#lvl{display:block;height:100%;width:0;background:#b6ff3b;transition:width .05s}
  button,a.btn{font:800 13px ui-monospace,monospace;letter-spacing:1.5px;text-transform:uppercase;border:0;border-radius:10px;padding:12px 18px;margin:0 8px 8px 0;cursor:pointer;background:#00f0ff;color:#02131a;text-decoration:none;display:inline-block}
  button:disabled{opacity:.4;cursor:default}button.stop{background:#ff3b6b;color:#fff}
  #done{margin-top:18px;padding:16px;border:1px solid #b6ff3b;border-radius:12px;background:#0d1128}
  small{color:#8a93b8}
</style></head><body><div id="app">
<video id="v" src="silent.mp4" muted playsinline preload="auto"></video>
<div id="status">Step 1: test your microphone</div>
<div id="meter"><i id="lvl"></i></div>
<div id="cue"><div id="cuehead">The line you say will appear here</div><span id="cuetext">Use headphones if you can, speak a little slower than normal, and leave a short pause between lines. Mistakes are fine: you can record again.</span></div>
<div id="next"></div>
<div id="bar"><i id="prog"></i></div>
<div>
  <button id="mic">1 · Test microphone</button>
  <button id="start" disabled>2 · Start (3, 2, 1)</button>
  <button id="stop" class="stop" disabled>Stop and save</button>
</div>
<div id="done" hidden>
  <strong>Recorded.</strong> Listen to it, then save it. If you are unhappy, just click Start again.<br><br>
  <audio id="play" controls style="width:100%"></audio><br><br>
  <a class="btn" id="dl" download="narration.wav">Download narration.wav</a><br>
  <small>Then run: <code>npm run demo:merge -- ~/Downloads/narration.wav</code></small>
</div>
</div>
<script>
const DATA = ${JSON.stringify(data)};
const v = document.getElementById('v');
const $ = (id) => document.getElementById(id);
const lines = [];
DATA.cues.forEach((c, si) => c.lines.forEach((l, li) => lines.push({ text: l.text, start: l.start, title: c.title, seg: si + 1, nseg: DATA.cues.length })));
lines.forEach((l, i) => { l.end = i + 1 < lines.length ? lines[i + 1].start : DATA.duration; });
let ctx, stream, proc, chunks = [], recording = false, captureAt = 0, playingAt = 0, raf = 0;

function show(i) {
  if (i < 0) { $('cuehead').textContent = 'Get ready'; return; }
  const l = lines[i];
  $('cuehead').textContent = 'Part ' + l.seg + ' of ' + l.nseg + ' · ' + l.title;
  $('cuetext').textContent = l.text;
  $('next').textContent = lines[i + 1] ? 'Next: ' + lines[i + 1].text : '';
}
function tick() {
  const t = v.currentTime;
  let i = -1;
  for (let k = 0; k < lines.length; k++) if (t >= lines[k].start - 0.05) i = k;
  if (i !== tick.last) { tick.last = i; show(i); }
  $('prog').style.width = (100 * t / DATA.duration) + '%';
  raf = requestAnimationFrame(tick);
}

$('mic').onclick = async () => {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true } });
  } catch (e) { $('status').textContent = 'Microphone blocked: allow it in the address bar, then click again'; return; }
  ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  (function meter() { an.getByteTimeDomainData(buf); let m = 0; for (const x of buf) m = Math.max(m, Math.abs(x - 128)); $('lvl').style.width = Math.min(100, m * 2.2) + '%'; requestAnimationFrame(meter); })();
  $('status').textContent = 'Say something: the green bar should move. Then click Start.';
  $('start').disabled = false; $('mic').disabled = true;
};

$('start').onclick = async () => {
  $('done').hidden = true; $('start').disabled = true;
  for (let n = 3; n >= 1; n--) { $('cuehead').textContent = 'Starting in'; $('cuetext').textContent = String(n); await new Promise(r => setTimeout(r, 1000)); }
  chunks = [];
  proc = ctx.createScriptProcessor(4096, 1, 1);
  const src = ctx.createMediaStreamSource(stream);
  const mute = ctx.createGain(); mute.gain.value = 0;
  proc.onaudioprocess = (e) => { if (recording) chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  recording = true; captureAt = performance.now();
  v.currentTime = 0;
  v.onplaying = () => { playingAt = performance.now(); };
  await v.play();
  $('status').textContent = '● Recording: read each line as it appears'; $('status').className = 'rec';
  $('stop').disabled = false; tick.last = -2; cancelAnimationFrame(raf); tick();
  v.onended = () => finish();
};
$('stop').onclick = () => finish();

function wav(samples, rate) {
  const b = new ArrayBuffer(44 + samples.length * 2), d = new DataView(b);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true);
  d.setUint16(22, 1, true); d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  w(36, 'data'); d.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); d.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([b], { type: 'audio/wav' });
}
function finish() {
  if (!recording) return;
  recording = false; v.pause(); cancelAnimationFrame(raf);
  let n = 0; for (const c of chunks) n += c.length;
  const all = new Float32Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const trim = Math.max(0, Math.round(((playingAt || captureAt) - captureAt) / 1000 * ctx.sampleRate)); // line the voice up with the first video frame
  const blob = wav(all.subarray(Math.min(trim, all.length)), ctx.sampleRate);
  const url = URL.createObjectURL(blob);
  $('play').src = url; $('dl').href = url; $('done').hidden = false;
  $('status').className = ''; $('status').textContent = 'Done. Listen back below, then save.';
  $('stop').disabled = true; $('start').disabled = false;
  $('cuehead').textContent = 'Finished'; $('cuetext').textContent = 'Nice. Listen to the recording below.';
  $('dl').click();
}
</script></body></html>`;
fs.writeFileSync(path.join(OUT, "record.html"), html);
console.log("wrote .demo/video/record.html, .demo/voiceover-script-timed.md, docs/voiceover-script.md");
