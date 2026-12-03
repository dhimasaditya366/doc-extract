"use client";

import { useRef, useState } from "react";
import type { Extraction } from "@/lib/schema";
import type { Flag } from "@/lib/validate";
import { compareExtraction, type Comparison } from "@/lib/compare";

type Sample = { id: string; file: string; truth: string; docType: string; notes: string };
type ApiResult = {
  status: "ok" | "flagged" | "invalid" | "error";
  data: Extraction | null;
  flags: Flag[];
  schemaErrors: string[];
  repaired: boolean;
  model: string | null;
  modelAttempts: string[];
  usage: { promptTokens: number; completionTokens: number };
  costUsd: number;
  latencyMs: number;
  remaining?: number;
  error?: string;
};

const MAX_EDGE = 2000; // px; enough for A4 text at ~170 dpi, keeps uploads well under the size limit

/** Downscale big photos in the browser: faster upload, fewer image tokens, same legibility. */
async function prepare(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 1.5 * 1024 * 1024) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("resize failed"))), "image/jpeg", 0.88));
  return new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
}

export default function Extractor({ samples }: { samples: Sample[] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ApiResult | null>(null);
  const [preview, setPreview] = useState<{ url: string; isPdf: boolean; name: string } | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function run(file: File, sample?: Sample) {
    setBusy(true);
    setError(null);
    setResult(null);
    setComparison(null);
    if (preview && !preview.url.startsWith("/")) URL.revokeObjectURL(preview.url);
    const isPdf = file.type === "application/pdf" || file.name.endsWith(".pdf");
    setPreview({ url: sample ? `/samples/${sample.file}` : URL.createObjectURL(file), isPdf, name: file.name });
    try {
      const body = new FormData();
      body.append("file", await prepare(file));
      const res = await fetch("/api/extract", { method: "POST", body });
      const json = await res.json();
      if (!res.ok && !json.status) throw new Error(json.error || `HTTP ${res.status}`);
      setResult(json);
      if (json.status === "error") setError(json.error);
      if (sample && json.data) {
        const truth = await fetch(`/samples/${sample.truth}`).then((r) => r.json());
        setComparison(compareExtraction(truth, json.data));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runSample(s: Sample) {
    const blob = await fetch(`/samples/${s.file}`).then((r) => r.blob());
    await run(new File([blob], s.file, { type: blob.type }), s);
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-[1fr_1.2fr]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f && !busy) run(f);
          }}
          className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center text-sm ${dragging ? "border-stone-900 bg-stone-100" : "border-stone-300 bg-white"}`}
        >
          <p className="text-stone-600">Drop a document here, or</p>
          <button
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="rounded-md bg-stone-900 px-4 py-2 text-white hover:bg-stone-700 disabled:opacity-50"
          >
            {busy ? "Extracting…" : "Choose a file"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) run(f);
              e.target.value = "";
            }}
          />
          <p className="text-xs text-stone-500">or try one of the fictional samples →</p>
        </div>
        <div className="rounded-lg border border-stone-200 bg-white p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">Samples (with ground truth)</div>
          <ul className="grid gap-1 text-xs sm:grid-cols-2">
            {samples.map((s) => (
              <li key={s.id}>
                <button
                  disabled={busy}
                  onClick={() => runSample(s)}
                  title={s.notes}
                  className="w-full rounded px-2 py-1 text-left font-mono hover:bg-stone-100 disabled:opacity-50"
                >
                  {s.file}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {(preview || result) && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            {preview &&
              (preview.isPdf ? (
                <iframe src={preview.url} title={preview.name} className="h-[640px] w-full rounded-lg border border-stone-200 bg-white" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.url} alt={preview.name} className="w-full rounded-lg border border-stone-200" />
              ))}
          </div>
          <div className="space-y-4">
            {busy && <p className="text-sm text-stone-500">Reading the document… (usually 3–10 s; longer if the primary model is busy)</p>}
            {result && <ResultView r={result} comparison={comparison} />}
          </div>
        </div>
      )}
    </div>
  );
}

function ResultView({ r, comparison }: { r: ApiResult; comparison: Comparison | null }) {
  const badge = {
    ok: "bg-emerald-100 text-emerald-800",
    flagged: "bg-amber-100 text-amber-800",
    invalid: "bg-red-100 text-red-800",
    error: "bg-red-100 text-red-800",
  }[r.status];
  const wrong = new Set([...(comparison?.header ?? []), ...(comparison?.lines ?? [])].filter((f) => !f.ok).map((f) => f.field));
  const flagged = new Set(r.flags.map((f) => f.field));
  const d = r.data;
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${badge}`}>{r.status.toUpperCase()}</span>
        <span className="text-xs text-stone-500">
          {r.model ?? "–"} · {(r.latencyMs / 1000).toFixed(1)} s · {r.usage.promptTokens.toLocaleString()} → {r.usage.completionTokens.toLocaleString()} tokens · est. $
          {r.costUsd.toFixed(5)}
          {r.repaired && " · needed JSON repair"}
          {r.modelAttempts.length > 1 && ` · attempts: ${r.modelAttempts.join(", ")}`}
        </span>
      </div>

      {comparison && (
        <div className={`rounded-md p-2 text-xs ${comparison.pass ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
          Ground truth: header {comparison.header.filter((f) => f.ok).length}/{comparison.header.length} · line cells{" "}
          {comparison.lines.filter((f) => f.ok).length}/{comparison.lines.length} · line count {comparison.lineCountOk ? "ok" : "wrong"}
          {comparison.spurious.length > 0 && ` · ${comparison.spurious.length} spurious`} — {comparison.pass ? "document passes" : "fields that differ are underlined in red"}
        </div>
      )}

      {r.flags.length > 0 && (
        <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          {r.flags.map((f, i) => (
            <li key={i}>
              <span className="font-mono font-semibold">{f.code}</span> <span className="font-mono">({f.field})</span>: {f.message}
            </li>
          ))}
        </ul>
      )}
      {r.schemaErrors.length > 0 && (
        <ul className="rounded-md bg-red-50 p-3 font-mono text-xs text-red-800">
          {r.schemaErrors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      {d && (
        <>
          <table className="w-full text-xs">
            <tbody>
              {(
                [
                  ["doc_type", d.doc_type],
                  ["doc_number", d.doc_number],
                  ["doc_date", d.doc_date],
                  ["due_date", d.due_date],
                  ["po_number", d.po_number],
                  ["currency", d.currency],
                  ["issuer.name", d.issuer.name],
                  ["recipient.name", d.recipient.name],
                  ["subtotal", fmt(d.subtotal)],
                  ["tax_amount", fmt(d.tax_amount)],
                  ["total", fmt(d.total)],
                  ...(d.delivery
                    ? [
                        ["delivery.vehicle_plate", d.delivery.vehicle_plate],
                        ["delivery.driver_name", d.delivery.driver_name],
                        ["delivery.received_by", d.delivery.received_by],
                      ]
                    : []),
                ] as [string, string | null][]
              ).map(([k, v]) => (
                <tr key={k} className="border-t border-stone-200">
                  <td className="w-40 py-1 font-mono text-stone-500">{k}</td>
                  <td className={cellClass(k, wrong, flagged)}>{v ?? <span className="text-stone-400">null</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-stone-500">
                <tr>
                  <th className="py-1">#</th>
                  <th>Description</th>
                  <th className="text-right">Qty</th>
                  <th>Unit</th>
                  <th className="text-right">Unit price</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.line_items.map((li, i) => (
                  <tr key={i} className="border-t border-stone-200">
                    <td className="py-1 pr-2 text-stone-400">{i + 1}</td>
                    <td className={cellClass(`line_items[${i}].description`, wrong, flagged)}>{li.description}</td>
                    <td className={`text-right ${cellClass(`line_items[${i}].quantity`, wrong, flagged)}`}>{fmt(li.quantity)}</td>
                    <td className={cellClass(`line_items[${i}].unit`, wrong, flagged)}>{li.unit}</td>
                    <td className={`text-right ${cellClass(`line_items[${i}].unit_price`, wrong, flagged)}`}>{fmt(li.unit_price)}</td>
                    <td className={`text-right ${cellClass(`line_items[${i}].amount`, wrong, flagged)}`}>{fmt(li.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <details>
            <summary className="cursor-pointer text-xs text-stone-500">Raw JSON</summary>
            <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-stone-900 p-3 text-[11px] text-stone-100">{JSON.stringify(d, null, 2)}</pre>
          </details>
        </>
      )}
    </div>
  );
}

const fmt = (n: number | null) => (n === null ? null : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const cellClass = (field: string, wrong: Set<string>, flagged: Set<string>) =>
  [
    "py-1",
    wrong.has(field) ? "underline decoration-red-500 decoration-2" : "",
    flagged.has(field) ? "bg-amber-50" : "",
  ].join(" ");
