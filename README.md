# Doc Extract — business documents to validated JSON

**Live demo:** https://doc-extract-phi.vercel.app · [/stats](https://doc-extract-phi.vercel.app/stats) (8 extractions/hour per visitor; runs on a free tier, so answers may come from a fallback model, and a request right after a model's cooldown expires can take ~15 s)

Upload a photo or PDF of an **invoice**, a **delivery note (Indonesian *surat jalan*)** or a **purchase order** and get back **schema-validated JSON**, plus **consistency checks** on the numbers and **flags** for anything a person should look at.

**Stack:** Next.js 16 (App Router, TypeScript) · Gemini vision through its OpenAI-compatible API · zod · Postgres (Supabase) for request logs · Vercel.

What it shows besides the extraction itself:

- **Evaluation:** 14 fictional documents with hand-checked ground truth (clean PDFs, phone photos, handwriting, a two-page PDF, a struck-through correction, a deliberately wrong subtotal), scored per field → [results](#evaluation)
- **Validation in two layers:** a zod schema (with one repair retry), then deterministic arithmetic rules that the model can't talk its way past
- **Observability:** every request logs tokens, estimated cost, latency, model attempts, repair and flags; there is a `/stats` page
- **Resilience:** the same model fallback chain and shared cooldown as my [qms-doc-rag](https://github.com/dhimasaditya366/qms-doc-rag) demo
- **Abuse protection and privacy:** per-IP and daily limits, size/type/page limits checked on the file's bytes, and uploaded files are never stored, only metadata
- **Least-privilege data access:** the app's database role can only `SELECT`/`INSERT` in its own schema

All companies, people, addresses, tax ids and plates in the samples are invented.

## Architecture

```mermaid
flowchart LR
  U["Browser<br/>upload or sample"] -->|"photos downscaled to ≤ 2000 px"| API["POST /api/extract"]
  API -->|"1. size ≤ 4 MB, type from magic bytes,<br/>PDF ≤ 3 pages"| API
  API -->|"2. rate limit: 8/h per IP + daily cap"| LOG
  API -->|"3. image or PDF as a data URL<br/>+ schema in the prompt"| LLM["Vision model + fallbacks<br/>gemini-3.8-flash → 3.7-flash →<br/>3.5-flash-lite → 3.1-flash-lite"]
  LLM -->|JSON| Z{"4. zod schema"}
  Z -->|invalid| R["5. one repair call<br/>(text only, same model)"]
  R --> Z2{"zod again"}
  Z -->|valid| V["6. business rules<br/>qty×price, Σ lines, +tax = total,<br/>required fields, model-uncertain fields"]
  Z2 -->|valid| V
  Z2 -->|still invalid| OUT
  V --> OUT["JSON + flags"]
  OUT -->|"7. metadata only: type, size, pages,<br/>tokens, cost, latency, attempts, flags"| LOG[("Postgres<br/>schema extract only")]
  LOG --> S["/stats"]
```

Code map:

| Path | What it does |
|---|---|
| [`src/lib/ai.ts`](src/lib/ai.ts) | Provider-agnostic Chat Completions client: model fallback, quota-aware cooldown shared through the log, image/PDF message parts |
| [`src/lib/schema.ts`](src/lib/schema.ts) | The output contract (zod) and the compact version of it that goes into the prompt |
| [`src/lib/extract.ts`](src/lib/extract.ts) | Prompt → vision call → parse → zod → repair retry → rules → log |
| [`src/lib/validate.ts`](src/lib/validate.ts) | Deterministic checks: line amounts, subtotal, total, dates, required fields |
| [`src/lib/upload.ts`](src/lib/upload.ts) | File checks: magic-byte type sniffing, size, PDF page count |
| [`src/lib/compare.ts`](src/lib/compare.ts) | Field-level comparison with ground truth (used by the eval and by the UI for samples) |
| [`src/lib/ratelimit.ts`](src/lib/ratelimit.ts) | Per-IP and daily limits, counted from the request log |
| [`src/app/api/extract/route.ts`](src/app/api/extract/route.ts) | Public endpoint |
| [`src/app/stats/page.tsx`](src/app/stats/page.tsx) | Live metrics |
| [`scripts/make_samples.py`](scripts/make_samples.py) | Renders the sample documents and writes their ground truth from the same data |
| [`scripts/eval.ts`](scripts/eval.ts) | Evaluation |
| [`scripts/setup-db.mjs`](scripts/setup-db.mjs) · [`scripts/check-role.mjs`](scripts/check-role.mjs) | One-off DDL with an isolation self-check; a check that runs as the app role |

## The output

One schema for all three document types ([`schema.ts`](src/lib/schema.ts)):

```jsonc
{
  "doc_type": "invoice",                 // invoice | delivery_note | purchase_order | other
  "doc_number": "AK/FKT/2611/0153",
  "doc_date": "2026-11-12",              // always ISO; the documents use "12 November 2026", "18/11/2026", "03.11.2026"…
  "due_date": "2026-12-12",
  "po_number": "PO/KTP/2611/0102",       // the PO this document refers to
  "currency": "IDR",
  "issuer":    { "name": "CV Arunika Kemasan", "address": "…", "tax_id": "02.468.135.7-432.000" },
  "recipient": { "name": "PT Kalimaya Teknik Presisi", "address": "…", "tax_id": "…" },
  "line_items": [ { "description": "Kardus double wall 60x40x40 cm", "quantity": 800, "unit": "pcs", "unit_price": 9750, "amount": 7800000 } ],
  "subtotal": 17564000, "tax_amount": 1932040, "total": 19496040,  // "Rp 17.564.000" → 17564000
  "delivery": null,                      // plate / driver / received_by on delivery notes
  "uncertain_fields": []                 // the model's own "I couldn't read this" list
}
```

The API returns it together with `flags` (e.g. `subtotal_mismatch`, `model_uncertain`), the model that answered, tokens, estimated cost and latency.

## Evaluation

`npm run eval` runs the **same code path as the API** over the 14 documents in [`public/samples/`](public/samples), each **3 times** (`EVAL_RUNS=3`) to see run-to-run variation.

| Sample | What makes it hard |
|---|---|
| `inv-01-clean-en.pdf`, `po-01-clean-en.pdf` | Nothing: text-based PDFs, the baseline |
| `inv-02-faktur-id.png`, `po-02-id-handwritten.png` | Indonesian labels, `1.234.567` number format, Indonesian month names, handwritten date |
| `inv-03-photo-skewed.jpg`, `po-03-photo-rotated.jpg` | Phone photos: 6–9° rotation, perspective, shadow, blur, JPEG artefacts, a red "PAID" stamp over the table |
| `inv-04-two-page.pdf` | 16 line items across two pages; the totals are only on page 2 |
| `inv-05-math-error.png` | The printed subtotal is wrong by Rp 100.000. Extraction must copy it as printed; validation must catch it |
| `dn-01`, `dn-02`, `dn-03` | Delivery notes without prices; one with handwritten quantities, plate, driver and receiver; one at 700 px / JPEG q35 |
| `dn-04-handwritten-correction.jpg` | Two printed quantities struck through and corrected by hand (50 → 48, 6 → 5) |
| `inv-07-extreme-lowres.jpg` | Stress test: 480 px wide, JPEG q25. Small digits are barely legible |
| `inv-06-receipt.png` | Narrow thermal-receipt layout in a monospace font |

How it scores ([`compare.ts`](src/lib/compare.ts)):

- **Header fields** and **line-item cells** are compared one by one.
  - Identifiers ignore separators and case (`PO/KTP/2611/0102` = `POKTP26110102`).
  - Numbers must match within 0.005; dates must be the exact ISO date.
  - Names ignore punctuation and case; line descriptions need ≥ 80% token overlap.
- Only fields that exist in the ground truth are scored. A value where the truth is `null` counts as **spurious** (a possible hallucination), so empty fields can't inflate accuracy.
- A **document passes** only if every scored field is right and the number of line items is right.
- **Consistency checks:** the arithmetic rules must fire on `inv-05` and stay quiet on every other document.

Latest run ([full per-document table and every wrong field](eval/results.md)):

| Metric | Value |
|---|---|
| Documents × runs | 14 × 3 = 42 extractions |
| **Document pass rate** (every field and the line count correct) | **85.7%** (36/42) — 12 of 14 documents pass in all 3 runs |
| Header field accuracy | 99.3% (441/444) |
| Line-item cell accuracy | 99.6% (843/846) |
| Line-item count correct | 42/42 (incl. the two-page PDF's 16 lines) |
| Spurious values (model filled a field that is empty on the document) | 0 |
| Schema-invalid / needed the repair retry | 0 / 0 |
| Deliberate arithmetic error (`inv-05`) detected | 3/3 runs |
| Other documents with consistent extracted totals (no false alarm) | 39/39 |
| Wrong fields that carried any flag | **0/6** (see below) |
| Latency p50 / p95 | 1.8 s / 4.4 s |
| Avg tokens in → out per document | 1,881 → 607 |
| Est. cost at paid-tier prices | $0.00043 per document ($0.018 for the whole run) |
| Model that answered | `gemini-3.5-flash-lite` (36 runs), `gemini-3.1-flash-lite` (6: one 3.5 call hung past the per-model time budget, and the cooldown routed the next 5 to 3.1); the two larger models were out of free-tier quota |

*Run on 2026-12-03. Per field: dates 42/42, totals 30/30, document numbers 42/42, line quantities 183/186, unit prices 144/144, issuer tax ids 33/36.*

**What failed, every time:**
- **`dn-04`, struck-through correction:** the printed `6` is struck through with a handwritten `5` next to it. The model read `65` in 3 of 3 runs. The other correction on the same page (`50` → `48`) was read right.
- **`inv-07`, 480 px stress test:** the issuer's tax id came back with two wrong digits (`02.468.106.7-…` instead of `02.468.135.7-…`). Every amount on the same page was right.

**Finding 1: the model's own confidence flags don't catch its errors.** None of the 6 wrong fields was in `uncertain_fields`.
- In the first run I then added one general prompt rule: a struck-through value is void, use the correction and mark the field uncertain.
- It didn't fix the misreading. The model now flags the correction it reads *correctly* (`50` → `48`) and still not the one it gets wrong.
- Both runs are kept: [`eval/results-v1.md`](eval/results-v1.md) is before the rule, [`eval/results.md`](eval/results.md) after; the pass rate is the same.
- Conclusion: self-reported uncertainty is a hint for the UI, not a control. The errors that matter need checks that don't depend on the model. Here both would have been caught by one:
  - the delivery note's quantity against its purchase order;
  - the NPWP against a supplier master list.

**Finding 2: the arithmetic rules work, and only because extraction doesn't calculate.**
- `inv-05`'s wrong subtotal was copied as printed and flagged in 3 of 3 runs.
- None of the 39 other extractions raised a false arithmetic alarm.

**How to read these numbers.** 14 documents that I generated myself are a smoke test, not a benchmark:
- the layouts are clean HTML renders, even when photographed;
- the fonts are standard;
- the handwriting is a handwriting *font*.

Real scans add creases, carbon copies, cut-off edges and real handwriting. The next steps for a harder set would be:
- 50+ real (anonymised) documents per type;
- cross-document checks (invoice ↔ PO ↔ delivery note);
- the same eval on the larger `gemini-3.8-flash` when quota allows, to see which of the two failures is a model-size problem.

## Design trade-offs

**Vision LLM instead of OCR + LLM.** A classic pipeline runs OCR (Tesseract, a cloud OCR API) and gives the text to an LLM.
- Against it: OCR flattens the layout. Which number belongs to which column, which value is struck through, and which label sits next to which value are exactly what invoices and delivery notes depend on.
- Against it: two services means two bills, two latencies and two failure modes.
- For it: a vision model reads the layout, the handwriting and the stamps in one call, at ~1,850 input tokens per page.
- What OCR would add: character-level confidence scores and bounding boxes, which a vision LLM doesn't give. For an audit trail ("show me where on the page this number came from") I'd add OCR as a second, cross-checking pass, not replace the vision call.
- PDFs go to the model as they are (Gemini accepts `data:application/pdf` through the OpenAI-compatible API), so a two-page PDF is one call and text-based PDFs keep their crisp text.

**Transcribe, don't compute.** The prompt tells the model to copy numbers exactly as printed and never to fill in a value by calculation. This is what makes the arithmetic checks meaningful: on `inv-05` a model that "helpfully" fixed the subtotal would hide the supplier's error. The checks then run in plain code ([`validate.ts`](src/lib/validate.ts)). They cost nothing, can't be talked out of a mismatch, and use a tolerance of 1 rupiah or 1 cent.

**Schema validation with one repair retry.** `response_format: json_object` makes the output JSON, but not *this* JSON. zod checks types, ISO dates and currency codes. When validation fails, the errors and the bad JSON go back to the same model once, **without the image**. Format errors (a number sent as `"1.250.000"`, a date as `"12/11/2026"`) don't need the page again, and the retry costs ~10× less. If the second answer is still invalid, the API returns `invalid` with the errors instead of guessing. In the eval runs the repair path was never needed. It exists for the cheaper fallback models and for unusual documents.

**Confidence flags: useful, but don't trust the model's own.** The model lists the fields it couldn't read confidently (`uncertain_fields`), and the API turns them into `model_uncertain` flags. The eval measures whether that helps, and the answer is: not much. See the finding under [Evaluation](#evaluation). LLMs are poorly calibrated about their own reading errors. The flags that do work are the deterministic ones. A practical system would add more of those, for example:
- match a delivery note's quantities with its purchase order;
- check NPWP / tax-id check digits;
- compare the issuer with a supplier master list.

**Model fallbacks and a shared cooldown.** These are reused from qms-doc-rag. On the free tier on the day of these runs, `gemini-3.8-flash` and `3.7-flash` returned 429 (daily quota), so **every eval answer came from the two flash-lite models** at the end of the chain. During the run one `3.5-flash-lite` call hung; the client gave up at the time budget, put that model on a 2-minute cooldown and answered the next five documents with `3.1-flash-lite`. Those runs scored the same. The client gives each model 12 s before moving on and skips a model that has hit its daily quota for 10 minutes. The budget was 20 s during the eval. The first request logged to the database then took 25 s: `3.8-flash` returned 503 and `3.7-flash` hung for the full 20 s before `3.5-flash-lite` answered. Since extractions take 1.5–4 s, the budget is now 12 s. The cooldown is seeded from `model_attempts` in the request log, so a cold serverless instance doesn't rediscover the outage. The numbers above are therefore for the cheapest models in the chain.

**Downscale in the browser.** Phone photos are often 4000 px and 3–8 MB. The browser resizes them to ≤ 2000 px (JPEG q0.88) before upload, which is still ~170 dpi for an A4 page. This keeps uploads under Vercel's 4.5 MB body limit, makes them faster and uses fewer image tokens. The server still enforces 4 MB.

**Upload checks on the bytes.** The file type comes from the magic bytes (`%PDF-`, `\x89PNG`, `\xFF\xD8\xFF`, `RIFF…WEBP`), not from the file name or the client's `Content-Type`. PDFs over 3 pages are refused before any model call, and an oversized `Content-Length` is refused before the body is read.

**Privacy: metadata only.** The file lives in memory for the length of the request. The log keeps type, size, page count, document type, line count, tokens, cost, latency, model attempts and flag codes: no image, no extracted values, no file name. IPs are stored as salted SHA-256 hashes.

**Rate limits from the log table.** The limits are 8 extractions/hour per IP and a daily cap (150 by default). They are counted from `extract.request_logs`, like in qms-doc-rag, so there is no extra service to run. A burst of parallel requests can overshoot by a few; a real product would use an atomic counter.

**Database isolation.** The app connects as `extract_app`, which has `SELECT` and `INSERT` on schema `extract` only: no `UPDATE` and no `DELETE`, because a log only needs to be appended to. `setup-db.mjs` is the only code that uses an admin connection. After the DDL it verifies that the role:
- can't reach any table outside `extract`;
- can't create objects anywhere;
- isn't a member of another role;
- can't call `SECURITY DEFINER` functions elsewhere.

**Deliberately left out:**
- Bounding boxes / "click a field to see it on the page" (needs OCR, see above).
- Batch upload and async jobs: one document per request keeps every request under Vercel's 60 s.
- Per-tenant field templates: one schema covers the three document types here.

## Run it locally

Prerequisites: Node 20+, a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) (the free tier works), and, for logging, `/stats` and rate limits, a Postgres database (e.g. Supabase).

```bash
npm install
cp .env.example .env            # set AI_API_KEY and IP_HASH_SALT

# Optional without a database: extraction works, nothing is logged, and the
# rate limit is skipped in development only (production refuses requests).
npm run setup-db -- path/to/admin.env   # schema extract + role extract_app; writes DATABASE_URL into .env
npm run check-role                      # proves extract_app can't reach other schemas or update/delete

npm run dev                             # http://localhost:3000
npm run extract -- public/samples/inv-03-photo-skewed.jpg   # one file from the command line
EVAL_RUNS=3 npm run eval                # writes eval/results.json and eval/results.md

# Regenerate the samples (needs Python with PyMuPDF and Pillow, and a handwriting font):
python scripts/make_samples.py [fonts_dir]
```

`.env` is gitignored. [`.env.example`](.env.example) lists every variable with comments.

### Deploying to Vercel

Import the repo and set `DATABASE_URL` (the `extract_app` transaction-pooler URL, port 6543), `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_FALLBACK_MODELS` and `IP_HASH_SALT`. Optional: `RATE_LIMIT_PER_HOUR`, `DAILY_CAP`, `MAX_UPLOAD_MB`. [`vercel.json`](vercel.json) pins the functions to `sin1`, next to the database.

## Repository layout

```
public/samples/   14 fictional documents + ground-truth JSON + manifest.json
eval/             results.json / results.md (latest run), results-v1.* (before the prompt change)
scripts/          make_samples.py, eval.ts, extract-file.ts, setup-db.mjs, check-role.mjs
src/lib/          ai.ts, schema.ts, extract.ts, validate.ts, upload.ts, compare.ts, ratelimit.ts, pricing.ts, db.ts
src/app/          upload UI (/), /stats, /api/extract
```

Costs on `/stats` and in the eval are **estimates** at paid-tier list prices set in [`src/lib/pricing.ts`](src/lib/pricing.ts). Check the provider's current prices; on the free tier the actual cost is $0.
