// Loads the runtime AI prompts from /prompts. next.config.mjs bundles that folder so it exists on Vercel.

import fs from "node:fs";
import path from "node:path";

const cache = new Map<string, string>();

export function loadPrompt(file: string): string {
  const hit = cache.get(file);
  if (hit !== undefined) return hit;
  const candidates = [path.join(process.cwd(), "prompts", file), path.join(__dirname, "../../prompts", file)];
  for (const p of candidates) {
    try {
      const text = fs.readFileSync(p, "utf8");
      cache.set(file, text);
      return text;
    } catch {
      /* try the next location */
    }
  }
  throw new Error(`Prompt file not found: prompts/${file}`);
}
