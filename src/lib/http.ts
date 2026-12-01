// HTTP helpers: JSON responses, CORS, and the wrapper that guarantees /api never returns HTML or a stack trace.

import { LockTimeoutError } from "@/ports/store";
import type { ApiResult } from "@/services/runs";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key",
  "Access-Control-Max-Age": "86400",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS },
  });
}

export const sendResult = (r: ApiResult) => json(r.body, r.status);

export function errorJson(status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response {
  return json({ status: "error", code, message, ...extra }, status);
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

/** Wrap a route: any thrown error becomes `500 {"code":"INTERNAL"}` JSON, never an HTML page or a stack trace. */
export function api<Ctx = unknown>(handler: (req: Request, ctx: Ctx) => Promise<Response>): (req: Request, ctx: Ctx) => Promise<Response> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (e) {
      if (e instanceof LockTimeoutError) return errorJson(503, "BUSY", "The run is busy with another request. Please retry in a moment.");
      console.error(`[api] ${req.method} ${new URL(req.url).pathname} failed:`, e instanceof Error ? e.message : e);
      return errorJson(500, "INTERNAL", "Something went wrong on our side. The request was not completed; please try again.");
    }
  };
}

/** Read a JSON body without ever throwing. `undefined` = no body, `null` = body was not valid JSON. */
export async function readJson(req: Request, maxBytes = 1_000_000): Promise<unknown | null | undefined> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new PayloadTooLarge();
  const text = await req.text();
  if (text.length > maxBytes) throw new PayloadTooLarge();
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export class PayloadTooLarge extends Error {}

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** JSON 405 handlers for every method an endpoint does not support, so a wrong method never returns an empty or HTML page. */
export function methodsExcept(allowed: string[]): Record<HttpMethod, () => Promise<Response>> {
  const handler = async () => {
    const res = errorJson(405, "METHOD_NOT_ALLOWED", `This endpoint supports ${allowed.join(" and ")}.`);
    res.headers.set("Allow", [...allowed, "OPTIONS"].join(", "));
    return res;
  };
  return { GET: handler, POST: handler, PUT: handler, PATCH: handler, DELETE: handler };
}
