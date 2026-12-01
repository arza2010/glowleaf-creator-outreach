import { getServices } from "@/lib/container";
import { api, preflight, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Every email the app has recorded, newest first, across all runs (includes rejection notices). */
export const GET = api(async (req: Request) => {
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 100);
  return sendResult(await getServices().mailLog(Number.isFinite(limit) ? limit : 100));
});
export const OPTIONS = () => preflight();
export const { POST, PUT, PATCH, DELETE } = methodsExcept(["GET"]);
