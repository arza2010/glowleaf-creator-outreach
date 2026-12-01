import { getServices } from "@/lib/container";
import { api, preflight, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = api(async (req: Request) => {
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 20);
  return sendResult(await getServices().listRuns(Number.isFinite(limit) ? limit : 20));
});
export const OPTIONS = () => preflight();
export const { POST, PUT, PATCH, DELETE } = methodsExcept(["GET"]);
