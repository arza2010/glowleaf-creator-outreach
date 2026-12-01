import { getServices } from "@/lib/container";
import { api, preflight, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = api(async () => sendResult(await getServices().health()));
export const OPTIONS = () => preflight();
export const { POST, PUT, PATCH, DELETE } = methodsExcept(["GET"]);
