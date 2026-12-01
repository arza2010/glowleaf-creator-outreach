// Catch-all for any /api path that has no route: always a JSON 404, never Next's HTML page.
import { errorJson, preflight } from "@/lib/http";

export const dynamic = "force-dynamic";

const notFound = async (req: Request) =>
  errorJson(404, "NOT_FOUND", `There is no endpoint ${req.method} ${new URL(req.url).pathname}. See /docs for the API.`);

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const HEAD = notFound;
export const OPTIONS = () => preflight();
