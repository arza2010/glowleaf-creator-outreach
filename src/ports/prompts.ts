// Loads the runtime AI prompts from /prompts. next.config.mjs bundles that folder so it exists on Vercel.

import fs from "node:fs";
import path from "node:path";

const cache = new Map<string, string>();

export function loadPrompt(file: string): string {
  const hit = cache.get(file);
  if (hit !== undefined) return hit;
  // Statically scoped to the prompts folder so the bundler traces only that folder.
  const text = fs.readFileSync(path.join(process.cwd(), "prompts", file), "utf8");
  cache.set(file, text);
  return text;
}
