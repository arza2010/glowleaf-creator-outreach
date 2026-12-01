import { getServices } from "@/lib/container";
import { api, errorJson, preflight, readJson, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function seconds(data: Record<string, unknown>, url: URL): number | null {
  const pick = (k: string) => data[k] ?? url.searchParams.get(k);
  const s = pick("advance_seconds");
  const m = pick("advance_minutes");
  if (s !== undefined && s !== null && s !== "") return Number(s);
  if (m !== undefined && m !== null && m !== "") return Number(m) * 60;
  return null;
}

/** Anyone may POST (a script, a person, a scheduler). */
export const POST = api(async (req: Request) => {
  const url = new URL(req.url);
  let data: Record<string, unknown> = {};
  try {
    const parsed = await readJson(req, 100_000);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    /* an unreadable body is treated as no body */
  }
  const runId = data.run_id ?? url.searchParams.get("run_id");
  return sendResult(await getServices().tick({ run_id: typeof runId === "string" && runId ? runId : null, advance_seconds: seconds(data, url) }));
});

/** GET is for the Vercel cron. If CRON_SECRET is set, the cron call must carry it. */
export const GET = api(async (req: Request) => {
  const svc = getServices();
  const secret = svc.config.cronSecret;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return errorJson(401, "UNAUTHORIZED", "This endpoint needs the cron secret.");
  const url = new URL(req.url);
  const runId = url.searchParams.get("run_id");
  return sendResult(await svc.tick({ run_id: runId || null, advance_seconds: seconds({}, url) }));
});

export const OPTIONS = () => preflight();
export const { PUT, PATCH, DELETE } = methodsExcept(["GET", "POST"]);
