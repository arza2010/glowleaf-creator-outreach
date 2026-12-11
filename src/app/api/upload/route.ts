import { getServices } from "@/lib/container";
import { isZipContainer } from "@/core/filetype";
import { looksLikeCsv } from "@/core/roster-csv";
import { api, errorJson, preflight, sendResult, methodsExcept } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BODY = 6 * 1024 * 1024; // a little over the 5 MB file limit, for multipart overhead
const FIELD_NAMES = ["file", "roster", "upload"];
const BAD_EXT = /\.(csv|tsv|txt|pdf|json|png|jpe?g|gif|html?|xml|md)$/i;
const BAD_TYPE = /^(text\/|image\/|audio\/|video\/|application\/(json|pdf|xml|x-www-form-urlencoded))/i;

const isRoster = (bytes: Uint8Array) => isZipContainer(bytes) || looksLikeCsv(bytes);

const wrongType = (name: string, type: string) =>
  errorJson(400, "NOT_AN_EXCEL_FILE", `That is not a roster file (${name || type || "unknown type"}). Upload the roster as an .xlsx workbook (or a .csv), see the template.`, {
    status: "rejected",
    run_id: null,
    emails_sent: 0,
    errors: [{ code: "NOT_AN_EXCEL_FILE", sheet: null, row: null, field: null, message: "The upload was not an Excel .xlsx file or a CSV roster. Upload the roster as an .xlsx workbook, or a .csv with a header row (see the templates)." }],
    warnings: [],
  });

const noFile = () =>
  errorJson(400, "NO_FILE", "No file was uploaded. Send the roster as multipart/form-data in the field `file`, or as the raw request body.", {
    status: "rejected",
    run_id: null,
    emails_sent: 0,
    errors: [{ code: "NO_FILE", sheet: null, row: null, field: null, message: "No file was uploaded. Choose the roster .xlsx or .csv file and upload it again." }],
    warnings: [],
  });

export const POST = api(async (req: Request) => {
  const key = req.headers.get("idempotency-key");
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return errorJson(413, "FILE_TOO_LARGE", "The file is larger than 5 MB. Please upload a smaller roster.", { status: "rejected", run_id: null, emails_sent: 0, errors: [{ code: "FILE_TOO_LARGE", sheet: null, row: null, field: null, message: "The file is larger than 5 MB." }], warnings: [] });

  let bytes: Uint8Array;
  if (ct.startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return noFile();
    }
    let file: File | null = null;
    for (const name of FIELD_NAMES) {
      const v = form.get(name);
      if (v && typeof v !== "string") {
        file = v;
        break;
      }
    }
    if (!file) for (const [, v] of form.entries()) if (typeof v !== "string") { file = v; break; } // any file field is fine
    if (!file) return noFile();
    bytes = new Uint8Array(await file.arrayBuffer());
    // The bytes decide, not the name: only turn a file away by name or type when it is neither an xlsx (ZIP) nor a roster-shaped CSV.
    if (!isRoster(bytes) && (BAD_TYPE.test(file.type) || BAD_EXT.test(file.name))) return wrongType(file.name, file.type);
  } else {
    bytes = new Uint8Array(await req.arrayBuffer());
    if (!isRoster(bytes) && /^(application\/json|text\/|application\/x-www-form-urlencoded|application\/xml|application\/pdf|image\/)/.test(ct)) return wrongType("", ct);
    if (bytes.byteLength === 0 && ct === "") return noFile();
  }
  return sendResult(await getServices().upload(bytes, { idempotencyKey: key }));
});

export const OPTIONS = () => preflight();
export const { GET, PUT, PATCH, DELETE } = methodsExcept(["POST"]);
