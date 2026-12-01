// Webhook for an inbound-email provider (SendGrid / Mailgun / Postmark style). The mailbox poller (IMAP) is the main path;
// this lets any provider that can POST parsed mail deliver replies instantly too.

import { getServices } from "@/lib/container";
import { api, errorJson, json, PayloadTooLarge, preflight, readJson, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const first = (d: Record<string, unknown>, keys: string[]): string => {
  for (const k of keys) {
    const v = d[k];
    if (typeof v === "string" && v.trim() !== "") return v;
  }
  return "";
};

/** "Riya Kapoor <riya@example.com>" -> "riya@example.com" */
const address = (v: string) => (/<([^>]+)>/.exec(v)?.[1] ?? v).trim().toLowerCase();

export const POST = api(async (req: Request) => {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  let data: Record<string, unknown>;
  try {
    if (ct.startsWith("application/x-www-form-urlencoded") || ct.startsWith("multipart/form-data")) {
      const form = await req.formData();
      data = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    } else {
      const parsed = await readJson(req, 2_000_000);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return errorJson(400, "INVALID_REQUEST", "Send the parsed email as JSON or form fields: from, subject, text.");
      data = parsed as Record<string, unknown>;
    }
  } catch (e) {
    if (e instanceof PayloadTooLarge) return errorJson(413, "PAYLOAD_TOO_LARGE", "The email is too large.");
    return errorJson(400, "INVALID_REQUEST", "The request body could not be read.");
  }
  const from = address(first(data, ["from", "sender", "From"]));
  const subject = first(data, ["subject", "Subject"]);
  const text = first(data, ["text", "body-plain", "stripped-text", "TextBody", "plain", "body"]);
  if (!from || !from.includes("@")) return errorJson(400, "INVALID_REQUEST", "`from` is required.");

  const svc = getServices();
  const messageId = first(data, ["message_id", "Message-Id", "message-id", "MessageID"]) || null;
  const out = await svc.processInbound({
    uid: 0,
    message_id: messageId,
    in_reply_to: first(data, ["in_reply_to", "In-Reply-To", "in-reply-to"]) || null,
    references: first(data, ["references", "References"]).split(/\s+/).filter(Boolean),
    from,
    subject,
    text,
    date: null,
    automated: false,
  });
  return json({ status: out.handled ? "processed" : "ignored", ...out }, 200);
});

export const OPTIONS = () => preflight();
export const { GET, PUT, PATCH, DELETE } = methodsExcept(["POST"]);
