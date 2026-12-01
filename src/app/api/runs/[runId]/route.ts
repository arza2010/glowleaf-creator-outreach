import { getServices } from "@/lib/container";
import { api, preflight, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = api(async (_req: Request, ctx: { params: Promise<{ runId: string }> }) => {
  const { runId } = await ctx.params;
  return sendResult(await getServices().getRun(runId));
});
export const OPTIONS = () => preflight();
export const { POST, PUT, PATCH, DELETE } = methodsExcept(["GET"]);
