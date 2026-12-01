// Turns the narration into speech with the voice built into macOS (offline, free) and lays each line at its on-screen cue.
//   npm run demo:voice      -> .demo/voiceover.wav, then merge it with the silent video (.demo/glowleaf-demo.mp4)
// Pick another voice with DEMO_VOICE (see `say -v '?'`) and a different pace with DEMO_RATE (words per minute, default 165).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { segments } from "./script";

const ROOT = path.resolve(__dirname, "../..");
const VOICE = process.env.DEMO_VOICE ?? "Tara";
const BASE_RATE = Number(process.env.DEMO_RATE ?? 165);
const HZ = 22050;

function readWav(file: string): Int16Array {
  const b = fs.readFileSync(file);
  let p = 12;
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === "data") {
      const end = Math.min(b.length, p + 8 + size);
      const n = Math.floor((end - (p + 8)) / 2);
      const out = new Int16Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(p + 8 + i * 2);
      return out;
    }
    p += 8 + size + (size % 2);
  }
  throw new Error(`no audio data in ${file}`);
}

function synth(text: string, rate: number): Int16Array {
  const tmp = path.join(os.tmpdir(), `glowleaf-say-${process.pid}.wav`);
  execFileSync("say", ["-v", VOICE, "-r", String(rate), "-o", tmp, `--data-format=LEI16@${HZ}`, text]);
  const pcm = readWav(tmp);
  fs.rmSync(tmp, { force: true });
  return pcm;
}

function writeWav(file: string, pcm: Int16Array) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length * 2, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(HZ, 24); h.writeUInt32LE(HZ * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length * 2, 40);
  fs.writeFileSync(file, Buffer.concat([h, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]));
}

const data = JSON.parse(fs.readFileSync(path.join(ROOT, ".demo/video/cues.json"), "utf8")) as { duration: number; cues: { id: string; lines: { text: string; start: number }[] }[] };
// wording comes from script.ts (so a reworded line needs no re-record); times come from the recording
const lines: { text: string; start: number }[] = [];
for (const c of data.cues) {
  const seg = segments.find((s) => s.id === c.id);
  c.lines.forEach((l, k) => lines.push({ text: seg?.lines[k]?.text ?? l.text, start: l.start }));
}

const total = Math.ceil((data.duration + 1) * HZ);
const out = new Int16Array(total);
let cursor = 0;
let late = 0;
lines.forEach((l, i) => {
  const slotEnd = i + 1 < lines.length ? lines[i + 1].start : data.duration;
  const start = Math.max(l.start, cursor + 0.3);
  let rate = BASE_RATE;
  let pcm = synth(l.text, rate);
  while (start + pcm.length / HZ > slotEnd + 1.5 && rate < 215) { // too long for its slot: speak a little faster
    rate += 12;
    pcm = synth(l.text, rate);
  }
  const at = Math.round(start * HZ);
  for (let j = 0; j < pcm.length && at + j < total; j++) out[at + j] = pcm[j];
  cursor = start + pcm.length / HZ;
  if (cursor > data.duration) late++;
  console.log(`  ${String(i + 1).padStart(2)}  ${start.toFixed(1).padStart(6)}s  ${(pcm.length / HZ).toFixed(1).padStart(4)}s  rate ${rate}  ${l.text.slice(0, 54)}`);
});
const file = path.join(ROOT, ".demo/voiceover.wav");
writeWav(file, out);
console.log(`\nVoice "${VOICE}": ${lines.length} lines, ends at ${cursor.toFixed(1)} s of ${data.duration.toFixed(1)} s${late ? `  (WARNING: ${late} line(s) run past the end of the video)` : ""}\nwrote ${path.relative(ROOT, file)}`);
