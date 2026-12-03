import { extractDocument } from "@/lib/extract";
import { checkRateLimit, clientIp, hashIp } from "@/lib/ratelimit";
import { checkUpload, MAX_BYTES } from "@/lib/upload";

export const maxDuration = 60;

/**
 * POST multipart/form-data with one field "file" (JPEG, PNG, WebP or PDF ≤ 3 pages).
 * The file is read into memory, sent to the model and dropped; only metadata is logged.
 */
export async function POST(request: Request) {
  // Cheap rejections first, before reading the body or touching the database.
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BYTES + 64 * 1024) {
    return Response.json({ error: `The file is larger than ${MAX_BYTES / 1024 / 1024} MB.` }, { status: 413 });
  }
  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return Response.json({ error: 'Send multipart/form-data with a "file" field.' }, { status: 400 });
  }
  if (!(file instanceof File)) return Response.json({ error: 'Missing "file" field.' }, { status: 400 });

  const upload = checkUpload(Buffer.from(await file.arrayBuffer()));
  if (!upload.ok) return Response.json({ error: upload.error }, { status: upload.status });

  const ipHash = hashIp(clientIp(request.headers));
  // The limits are counted from the request log. Without a database only local development may run unlimited.
  if (!process.env.DATABASE_URL && process.env.NODE_ENV === "production") {
    return Response.json({ error: "The service is not configured (no database for rate limiting)." }, { status: 503 });
  }
  const limit = process.env.DATABASE_URL ? await checkRateLimit(ipHash) : ({ ok: true, remaining: Infinity } as const);
  if (!limit.ok) {
    const message =
      limit.reason === "daily"
        ? "This public demo has reached its daily extraction limit. Please come back tomorrow."
        : "You've reached the hourly limit of extractions for this demo. Please try again later.";
    return Response.json({ error: message, retryAfterSec: limit.retryAfterSec }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } });
  }

  const r = await extractDocument(upload.input, { source: "web", ipHash });
  return Response.json(
    {
      status: r.status,
      data: r.data,
      flags: r.flags,
      schemaErrors: r.schemaErrors,
      repaired: r.repaired,
      model: r.model,
      modelAttempts: r.modelAttempts,
      usage: r.usage,
      costUsd: r.costUsd,
      latencyMs: r.latencyMs,
      remaining: limit.remaining,
      error: r.status === "error" ? "The AI provider is busy or failed. Please try again in a minute." : undefined,
    },
    { status: r.status === "error" ? 502 : 200 }
  );
}
