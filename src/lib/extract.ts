import { AiError, chatComplete, seedCooldowns, type ChatMessage, type Usage } from "./ai";
import { db } from "./db";
import { chatCostUsd } from "./pricing";
import { extractionSchema, SCHEMA_FOR_PROMPT, type Extraction } from "./schema";
import { validateExtraction, type Flag } from "./validate";

export type ExtractInput = {
  bytes: Buffer;
  mime: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  pages: number;
};

export type ExtractResult = {
  status: "ok" | "flagged" | "invalid" | "error";
  data: Extraction | null;
  flags: Flag[];
  /** Schema errors left after the repair retry (status "invalid"). */
  schemaErrors: string[];
  repaired: boolean;
  model: string | null;
  modelAttempts: string[];
  usage: Usage;
  costUsd: number;
  latencyMs: number;
  error?: string;
};

const SYSTEM_PROMPT = `You extract data from business documents (invoices, delivery notes / "surat jalan", purchase orders), often from Indonesia, often photographed.

Return ONE JSON object with exactly this shape and nothing else (no markdown fences, no comments):
${SCHEMA_FOR_PROMPT}

Rules:
- Transcribe, do not calculate. Copy every number exactly as printed, even if the arithmetic on the document looks wrong. Never fill a missing value by computing it.
- Numbers are JSON numbers without separators or currency symbols. Indonesian format uses "." for thousands and "," for decimals: "Rp 1.250.000,50" -> 1250000.5. English format: "1,250,000.50" -> 1250000.5.
- Dates are YYYY-MM-DD. Numeric dates on these documents are day-first (DD/MM/YYYY or DD.MM.YYYY). Indonesian month names: Januari, Februari, Maret, April, Mei, Juni, Juli, Agustus, September, Oktober, November, Desember.
- Use null for anything not printed on the document. Do not invent names, addresses or tax ids.
- The issuer is the company in the letterhead (for a purchase order that is the buyer). The recipient is the bill-to / deliver-to / vendor party.
- If there are several pages, they are one document: merge the line items of all pages in order and take the totals from wherever they are printed.
- Line items are the goods/services rows only (not subtotal, tax or total rows). Keep descriptions as printed.
- Stamps such as "PAID" / "LUNAS" and signatures are not data.
- A value that is struck through is void: use the correction written next to it (often handwritten), and add that field to "uncertain_fields".
- Read handwriting too. Put the path of every field you could not read with confidence in "uncertain_fields" (e.g. "doc_date", "line_items[2].quantity"). Leave it empty when everything is clear.`;

/** Model output → object: tolerate markdown fences and leading/trailing prose. */
function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("no JSON object in the response");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function check(text: string): { ok: true; data: Extraction } | { ok: false; errors: string[] } {
  let raw: unknown;
  try {
    raw = parseJson(text);
  } catch (e) {
    return { ok: false, errors: [`invalid JSON: ${(e as Error).message}`] };
  }
  const parsed = extractionSchema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, errors: parsed.error.issues.slice(0, 15).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
}

/**
 * Upload → one vision call → schema check → (one text-only repair call if the
 * JSON is invalid) → business-rule flags → log metadata. The uploaded file is
 * only held in memory for the duration of the request.
 */
export async function extractDocument(input: ExtractInput, opts: { source: "web" | "eval"; ipHash?: string }): Promise<ExtractResult> {
  const t0 = Date.now();
  const usage: Usage = { promptTokens: 0, completionTokens: 0 };
  let costUsd = 0;
  const attempts: string[] = [];
  let model: string | null = null;
  let repaired = false;

  const finish = async (r: Omit<ExtractResult, "usage" | "costUsd" | "latencyMs" | "modelAttempts" | "model" | "repaired">) => {
    const result: ExtractResult = { ...r, usage, costUsd, latencyMs: Date.now() - t0, modelAttempts: attempts, model, repaired };
    await logRequest(input, result, opts).catch((e) => console.error("log failed:", (e as Error).message));
    return result;
  };

  try {
    // Shared circuit breaker: learn which models other instances just saw failing.
    await loadRecentAttempts().catch(() => {});

    const dataUrl = `data:${input.mime};base64,${input.bytes.toString("base64")}`;
    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          { type: "text", text: input.pages > 1 ? `This document has ${input.pages} pages.` : "Extract this document." },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ];

    const first = await chatComplete(messages, { json: true, temperature: 0, maxTokens: 4096, deadlineMs: 50_000 });
    model = first.model;
    attempts.push(...first.attempts);
    usage.promptTokens += first.usage.promptTokens;
    usage.completionTokens += first.usage.completionTokens;
    costUsd += chatCostUsd(first.model, first.usage.promptTokens, first.usage.completionTokens);

    let checked = check(first.text);
    if (!checked.ok) {
      // Repair retry, text only: format errors (a number sent as "1.250.000", a date as "12/11/2026")
      // don't need the image again, and leaving it out keeps the retry ~10x cheaper.
      repaired = true;
      const repair = await chatComplete(
        [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: `This JSON extracted from a document failed validation.\n\nERRORS:\n${checked.errors.join("\n")}\n\nJSON:\n${first.text.slice(0, 12_000)}\n\nReturn the corrected JSON object only. Fix the format; do not change values you cannot verify — use null instead.`,
          },
        ],
        { json: true, temperature: 0, maxTokens: 4096, deadlineMs: 25_000, models: [first.model] }
      );
      attempts.push(...repair.attempts.map((a) => `repair:${a}`));
      usage.promptTokens += repair.usage.promptTokens;
      usage.completionTokens += repair.usage.completionTokens;
      costUsd += chatCostUsd(repair.model, repair.usage.promptTokens, repair.usage.completionTokens);
      checked = check(repair.text);
    }

    if (!checked.ok) return finish({ status: "invalid", data: null, flags: [], schemaErrors: checked.errors });
    const flags = validateExtraction(checked.data);
    return finish({ status: flags.length ? "flagged" : "ok", data: checked.data, flags, schemaErrors: [] });
  } catch (e) {
    if (e instanceof AiError) attempts.push(...e.attempts.filter((a) => !attempts.includes(a)));
    return finish({ status: "error", data: null, flags: [], schemaErrors: [], error: (e as Error).message });
  }
}

let lastSeed = 0;
async function loadRecentAttempts() {
  if (Date.now() - lastSeed < 15_000) return;
  lastSeed = Date.now();
  const { rows } = await db().query(
    `select created_at, model_attempts from extract.request_logs
      where created_at > now() - interval '15 minutes' and cardinality(model_attempts) > 0
      order by created_at desc limit 50`
  );
  seedCooldowns(rows.map((r) => ({ at: new Date(r.created_at), attempts: (r.model_attempts as string[]).filter((a) => !a.startsWith("repair:")) })));
}

/** Metadata only: no file bytes, no extracted values. */
async function logRequest(input: ExtractInput, r: ExtractResult, opts: { source: "web" | "eval"; ipHash?: string }) {
  await db().query(
    `insert into extract.request_logs
       (source, ip_hash, status, mime_type, file_bytes, pages, doc_type, line_items, model, model_attempts,
        prompt_tokens, completion_tokens, cost_usd, latency_ms, repaired, flags, error)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [
      opts.source,
      opts.ipHash ?? null,
      r.status,
      input.mime,
      input.bytes.length,
      input.pages,
      r.data?.doc_type ?? null,
      r.data?.line_items.length ?? null,
      r.model,
      r.modelAttempts,
      r.usage.promptTokens,
      r.usage.completionTokens,
      r.costUsd,
      r.latencyMs,
      r.repaired,
      [...new Set(r.flags.map((f) => f.code))],
      r.error?.slice(0, 500) ?? null,
    ]
  );
}
