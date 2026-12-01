// Makes the silent demo video end to end:  npm run demo:video
//   builds the video tool, starts the app in a SAFE mode (memory store, email outbox only, real AI), records the demo,
//   encodes it small, and builds the teleprompter. Nothing is emailed to anyone.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const PORT = 3700;
const TARGET_MB = process.env.DEMO_TARGET_MB ?? "8.5"; // total size including your narration
const sh = (cmd: string, args: string[], env: Record<string, string> = {}) => execFileSync(cmd, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });

async function healthy(): Promise<Record<string, unknown> | null> {
  try {
    return (await (await fetch(`http://localhost:${PORT}/api/health`)).json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function main() {
  fs.mkdirSync(path.join(root, ".demo"), { recursive: true });
  console.log("1/5 building the video tool (Apple AVFoundation, nothing to download)...");
  sh("swiftc", ["-swift-version", "5", "-O", "-o", ".demo/tool", "scripts/video/encode.swift"]);

  if (!fs.existsSync(path.join(root, ".next/BUILD_ID"))) {
    console.log("   building the app first...");
    sh("npm", ["run", "build"]);
  }
  console.log("2/5 starting the app in safe mode (memory store, email outbox only)...");
  const server = spawn("npx", ["next", "start", "-p", String(PORT)], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, EMAIL_MODE: "outbox", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "", KV_REST_API_URL: "", KV_REST_API_TOKEN: "", ENABLE_TEST_CONTROLS: "true" },
  });
  try {
    let h = null;
    for (let i = 0; i < 40 && !h; i++) {
      await new Promise((r) => setTimeout(r, 500));
      h = await healthy();
    }
    if (!h || h.email_mode !== "outbox" || h.store !== "memory") throw new Error(`The demo app is not in safe mode: ${JSON.stringify(h)}`);
    console.log(`   OK: store=${h.store} email=${h.email_mode} ai=${h.llm}`);

    console.log("3/5 recording (about 5 minutes, in real time)...");
    sh("npx", ["tsx", "scripts/video/record.ts"], { DEMO_BASE: `http://localhost:${PORT}` });
  } finally {
    server.kill("SIGTERM");
    try { execFileSync("pkill", ["-f", `next start -p ${PORT}`], { stdio: "ignore" }); } catch { /* already stopped */ }
  }

  console.log("4/5 encoding...");
  sh(".demo/tool", ["encode", "--times", ".demo/video/times.json", "--frames", ".demo/video/frames", "--out", ".demo/video/silent.mp4", "--target-mb", TARGET_MB, "--reserve-kbps", "72"]);
  fs.rmSync(path.join(root, ".demo/video/frames"), { recursive: true, force: true });

  console.log("5/5 building the teleprompter and the timed script...");
  sh("npx", ["tsx", "scripts/video/make-teleprompter.ts"]);
  console.log("\nDone. Next: npm run demo:record   (opens the teleprompter; read the lines; it records your voice)");
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
