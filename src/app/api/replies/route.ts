import { getServices } from "@/lib/container";
import { api, errorJson, PayloadTooLarge, preflight, readJson, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const BODY_ALIASES = ["body", "text", "reply", "message", "content"];
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : typeof v === "number" ? String(v) : null);

export const POST = api(async (req: Request) => {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  let data: Record<string, unknown>;
  try {
    if (ct.startsWith("application/x-www-form-urlencoded") || ct.startsWith("multipart/form-data")) {
      const form = await req.formData();
      data = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    } else {
      const parsed = await readJson(req);
      if (parsed === null || parsed === undefined || typeof parsed !== "object" || Array.isArray(parsed)) {
        return errorJson(400, "INVALID_REQUEST", 'Send a JSON object, for example { "invite_id": "INV-001", "body": "Yes, 12000 works" }.');
      }
      data = parsed as Record<string, unknown>;
    }
  } catch (e) {
    if (e instanceof PayloadTooLarge) return errorJson(413, "PAYLOAD_TOO_LARGE", "The reply is larger than 1 MB.");
    return errorJson(400, "INVALID_REQUEST", "The request body could not be read.");
  }

  // `body` may be empty or null (that means an unclear reply), but it must be text if present.
  let body: string | null = null;
  for (const k of BODY_ALIASES) {
    const v = data[k];
    if (v === undefined || v === null) continue;
    if (typeof v === "string") body = v;
    else if (typeof v === "number" || typeof v === "boolean") body = String(v);
    else return errorJson(400, "INVALID_REQUEST", `"${k}" must be text.`);
    break;
  }

  const result = await getServices().reply({
    run_id: str(data.run_id ?? data.runId),
    invite_id: str(data.invite_id ?? data.inviteId ?? data.invite),
    body,
    from: str(data.from),
    message_id: str(data.message_id ?? data.messageId),
    idempotencyKey: req.headers.get("idempotency-key"),
  });
  return sendResult(result);
});

export const OPTIONS = () => preflight();
export const { GET, PUT, PATCH, DELETE } = methodsExcept(["POST"]);
