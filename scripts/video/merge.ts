// Puts your recorded voiceover on the silent video and keeps the file under 10 MB.
//   npm run demo:merge -- ~/Downloads/narration.wav
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const audio = process.argv[2];
if (!audio || !fs.existsSync(audio)) {
  console.error("Usage: npm run demo:merge -- /path/to/narration.wav   (the file the teleprompter page saved)");
  process.exit(1);
}
const tool = path.join(root, ".demo/tool");
const silent = path.join(root, ".demo/video/silent.mp4");
const out = path.join(root, ".demo/glowleaf-demo.mp4");
if (!fs.existsSync(tool) || !fs.existsSync(silent)) {
  console.error("Run npm run demo:video first (it builds the silent video).");
  process.exit(1);
}
execFileSync(tool, ["merge", "--video", silent, "--audio", path.resolve(audio), "--out", out, "--audio-kbps", "64"], { stdio: "inherit" });
const mb = fs.statSync(out).size / 1_000_000;
console.log(`\n${mb.toFixed(2)} MB  ->  ${out}`);
console.log(mb < 10 ? "Under 10 MB: ready to upload to Drive." : "WARNING: over 10 MB. Re-run npm run demo:video with a smaller target (see make.ts).");
