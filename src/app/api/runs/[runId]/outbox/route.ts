import { getServices } from "@/lib/container";
import { api, preflight, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = api(async (req: Request, ctx: { params: Promise<{ runId: string }> }) => {
  const { runId } = await ctx.params;
  const svc = getServices();
  await svc.getRun(runId); // runs due timers and polls the mailbox first
  return sendResult(await svc.outbox(runId, new URL(req.url).searchParams.get("invite_id")));
});
export const OPTIONS = () => preflight();
export const { POST, PUT, PATCH, DELETE } = methodsExcept(["GET"]);
