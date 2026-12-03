/**
 * Offline evaluation over the bundled samples (same code path as /api/extract).
 *
 *  - Per-field accuracy: header fields and line-item cells, with normalised
 *    matching (identifiers ignore separators/case, numbers within 0.005,
 *    dates exact ISO, names ignore punctuation/case).
 *  - Document pass rate: every scored field and the line-item count correct.
 *  - Consistency checks: the arithmetic rules from validate.ts on the
 *    extracted data — they must fire on the deliberately wrong sample and
 *    stay quiet on the others.
 *  - Confidence flags: how many wrong fields the model or the rules flagged.
 *
 * Usage: npm run eval [-- <sample-id>]     (writes eval/results.json and eval/results.md)
 * Env:   EVAL_RUNS=1 (repeat each document), EVAL_DELAY_MS=4000
 */
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extractDocument, type ExtractResult } from "../src/lib/extract";
import { compareExtraction, type Comparison } from "../src/lib/compare";
import { checkUpload } from "../src/lib/upload";
import type { Extraction } from "../src/lib/schema";

type ManifestItem = { id: string; file: string; truth: string; doc_type: string; notes: string; expect_flags: string[] };
type Row = {
  id: string;
  run: number;
  status: ExtractResult["status"];
  model: string | null;
  attempts: string[];
  repaired: boolean;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  comparison: Comparison | null;
  arithmeticFlags: string[];
  expectedFlags: string[];
  uncertain: string[];
  wrongFields: string[];
  wrongFlagged: string[];
  error?: string;
};

const DIR = "public/samples";
const RUNS = Number(process.env.EVAL_RUNS || 1);
const DELAY_MS = Number(process.env.EVAL_DELAY_MS || 4000);
const ARITH = new Set(["line_amount_mismatch", "subtotal_mismatch", "total_mismatch"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "–");

async function main() {
  const manifest: ManifestItem[] = JSON.parse(readFileSync(`${DIR}/manifest.json`, "utf8"));
  const only = process.argv[2];
  const rows: Row[] = [];

  for (const item of manifest.filter((m) => !only || m.id === only)) {
    const truth: Extraction = JSON.parse(readFileSync(`${DIR}/${item.truth}`, "utf8"));
    const upload = checkUpload(readFileSync(`${DIR}/${item.file}`));
    if (!upload.ok) throw new Error(`${item.file}: ${upload.error}`);

    for (let run = 1; run <= RUNS; run++) {
      let r = await extractDocument(upload.input, { source: "eval" });
      // A provider rate limit is not a wrong answer: wait for the per-minute window and retry.
      for (let retry = 1; r.status === "error" && retry <= 3; retry++) {
        console.log(`  ${item.id}: ${r.error?.slice(0, 120)} — waiting 60 s (retry ${retry}/3)`);
        await sleep(60_000);
        r = await extractDocument(upload.input, { source: "eval" });
      }
      const comparison = r.data ? compareExtraction(truth, r.data) : null;
      const wrong = comparison ? [...comparison.header, ...comparison.lines].filter((f) => !f.ok).map((f) => f.field) : [];
      const flaggedFields = new Set(r.flags.map((f) => f.field));
      // A wrong line cell counts as flagged if anything on that line was flagged.
      const isFlagged = (field: string) =>
        flaggedFields.has(field) || [...flaggedFields].some((f) => f.split(".")[0] === field.split(".")[0] && field.startsWith("line_items["));
      const row: Row = {
        id: item.id,
        run,
        status: r.status,
        model: r.model,
        attempts: r.modelAttempts,
        repaired: r.repaired,
        latencyMs: r.latencyMs,
        tokensIn: r.usage.promptTokens,
        tokensOut: r.usage.completionTokens,
        costUsd: r.costUsd,
        comparison,
        arithmeticFlags: r.flags.filter((f) => ARITH.has(f.code)).map((f) => f.code),
        expectedFlags: item.expect_flags,
        uncertain: r.data?.uncertain_fields ?? [],
        wrongFields: wrong,
        wrongFlagged: wrong.filter(isFlagged),
        error: r.error,
      };
      rows.push(row);
      const c = comparison;
      console.log(
        `${item.id.padEnd(26)} ${r.status.padEnd(8)} ${c ? (c.pass ? "PASS" : "FAIL") : "----"} ` +
          `hdr ${c ? `${c.header.filter((f) => f.ok).length}/${c.header.length}` : "-"} ` +
          `lines ${c ? `${c.lines.filter((f) => f.ok).length}/${c.lines.length}` : "-"} ` +
          `${(r.latencyMs / 1000).toFixed(1)}s ${r.model ?? ""}${wrong.length ? `  wrong: ${wrong.join(", ")}` : ""}`
      );
      await sleep(DELAY_MS);
    }
  }

  writeReport(rows, manifest);
  process.exit(0);
}

function writeReport(rows: Row[], manifest: ManifestItem[]) {
  const scored = rows.filter((r) => r.comparison);
  const header = scored.flatMap((r) => r.comparison!.header);
  const lines = scored.flatMap((r) => r.comparison!.lines);
  const spurious = scored.flatMap((r) => r.comparison!.spurious.map((s) => `${r.id}: ${s.field}=${JSON.stringify(s.actual)}`));
  const passed = scored.filter((r) => r.comparison!.pass).length;
  const ok = rows.filter((r) => r.status === "ok" || r.status === "flagged");
  const lat = ok.map((r) => r.latencyMs).sort((a, b) => a - b);
  const q = (p: number) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] : NaN);
  const cost = rows.reduce((s, r) => s + r.costUsd, 0);

  // Per-field accuracy, grouped by field name (line cells grouped by column).
  const byField = new Map<string, { ok: number; n: number }>();
  for (const f of [...header, ...lines]) {
    const key = f.field.replace(/^line_items\[\d+\]\./, "line.");
    const e = byField.get(key) ?? { ok: 0, n: 0 };
    e.n++;
    if (f.ok) e.ok++;
    byField.set(key, e);
  }

  // Consistency checks on the extracted data.
  const expectFlagRows = rows.filter((r) => r.expectedFlags.length);
  const caught = expectFlagRows.filter((r) => r.expectedFlags.every((f) => r.arithmeticFlags.includes(f))).length;
  const cleanRows = rows.filter((r) => !r.expectedFlags.length && r.comparison);
  const falseAlarms = cleanRows.filter((r) => r.arithmeticFlags.length);
  const consistentDocs = cleanRows.filter((r) => !r.arithmeticFlags.length).length;

  const wrongTotal = rows.reduce((s, r) => s + r.wrongFields.length, 0);
  const wrongFlagged = rows.reduce((s, r) => s + r.wrongFlagged.length, 0);
  const uncertainTotal = rows.reduce((s, r) => s + r.uncertain.length, 0);
  const models = [...new Set(rows.map((r) => r.model).filter(Boolean))];
  const fellBack = rows.filter((r) => r.attempts.filter((a) => !a.startsWith("repair:")).length > 1).length;

  const summary = {
    date: new Date().toISOString().slice(0, 10),
    documents: manifest.length,
    runs: rows.length,
    extracted: scored.length,
    errors: rows.filter((r) => r.status === "error").length,
    schemaInvalid: rows.filter((r) => r.status === "invalid").length,
    repaired: rows.filter((r) => r.repaired).length,
    documentPassRate: pct(passed, rows.length),
    passed,
    headerFieldAccuracy: pct(header.filter((f) => f.ok).length, header.length),
    headerFields: `${header.filter((f) => f.ok).length}/${header.length}`,
    lineCellAccuracy: pct(lines.filter((f) => f.ok).length, lines.length),
    lineCells: `${lines.filter((f) => f.ok).length}/${lines.length}`,
    lineCountCorrect: `${scored.filter((r) => r.comparison!.lineCountOk).length}/${scored.length}`,
    spuriousFields: spurious.length,
    deliberateErrorCaught: `${caught}/${expectFlagRows.length}`,
    arithmeticConsistentDocs: `${consistentDocs}/${cleanRows.length}`,
    falseArithmeticAlarms: falseAlarms.map((r) => `${r.id}: ${r.arithmeticFlags.join(",")}`),
    wrongFieldsFlagged: `${wrongFlagged}/${wrongTotal}`,
    uncertainFieldsReported: uncertainTotal,
    latencyP50s: +(q(0.5) / 1000).toFixed(1),
    latencyP95s: +(q(0.95) / 1000).toFixed(1),
    avgTokensIn: Math.round(ok.reduce((s, r) => s + r.tokensIn, 0) / (ok.length || 1)),
    avgTokensOut: Math.round(ok.reduce((s, r) => s + r.tokensOut, 0) / (ok.length || 1)),
    estCostUsd: +cost.toFixed(5),
    estCostPerDocUsd: +(cost / (rows.length || 1)).toFixed(6),
    models,
    fellBack: `${fellBack}/${rows.length}`,
  };

  mkdirSync("eval", { recursive: true });
  writeFileSync("eval/results.json", JSON.stringify({ summary, byField: Object.fromEntries(byField), spurious, rows }, null, 2) + "\n");

  const md: string[] = [];
  md.push(`# Eval results (${summary.date})`, "");
  md.push("| Metric | Value |", "|---|---|");
  md.push(`| Documents × runs | ${summary.documents} × ${RUNS} = ${summary.runs} |`);
  md.push(`| Document pass rate (every field + line count correct) | **${summary.documentPassRate}** (${passed}/${rows.length}) |`);
  md.push(`| Header field accuracy | ${summary.headerFieldAccuracy} (${summary.headerFields}) |`);
  md.push(`| Line-item cell accuracy | ${summary.lineCellAccuracy} (${summary.lineCells}) |`);
  md.push(`| Line-item count correct | ${summary.lineCountCorrect} |`);
  md.push(`| Spurious values (truth is null, model returned something) | ${summary.spuriousFields} |`);
  md.push(`| Schema-invalid after repair / needed repair | ${summary.schemaInvalid} / ${summary.repaired} |`);
  md.push(`| Deliberate arithmetic error detected | ${summary.deliberateErrorCaught} |`);
  md.push(`| Other docs whose extracted numbers add up (no false alarm) | ${summary.arithmeticConsistentDocs} |`);
  md.push(`| Wrong fields that were flagged (uncertain or rule) | ${summary.wrongFieldsFlagged} |`);
  md.push(`| Latency p50 / p95 | ${summary.latencyP50s} s / ${summary.latencyP95s} s |`);
  md.push(`| Avg tokens in → out | ${summary.avgTokensIn} → ${summary.avgTokensOut} |`);
  md.push(`| Est. cost (paid-tier prices) | $${summary.estCostUsd} total, $${summary.estCostPerDocUsd} per document |`);
  md.push(`| Model(s) that answered | ${models.join(", ")} (fallback needed: ${summary.fellBack}) |`, "");

  md.push("## Accuracy by field", "", "| Field | Correct | Accuracy |", "|---|---|---|");
  for (const [k, v] of byField) md.push(`| \`${k}\` | ${v.ok}/${v.n} | ${pct(v.ok, v.n)} |`);
  md.push("");

  md.push("## Per document", "", "| Document | Status | Pass | Header | Line cells | Arithmetic flags | Uncertain (model) | Wrong fields | Latency | Model |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows) {
    const c = r.comparison;
    md.push(
      `| ${r.id} | ${r.status}${r.repaired ? " (repaired)" : ""} | ${c ? (c.pass ? "✅" : "❌") : "–"} | ${c ? `${c.header.filter((f) => f.ok).length}/${c.header.length}` : "–"} | ${c ? `${c.lines.filter((f) => f.ok).length}/${c.lines.length}` : "–"} | ${r.arithmeticFlags.join(", ") || "–"}${r.expectedFlags.length ? ` (expected: ${r.expectedFlags.join(", ")})` : ""} | ${r.uncertain.join(", ") || "–"} | ${r.wrongFields.map((f) => `\`${f}\``).join(", ") || "–"} | ${(r.latencyMs / 1000).toFixed(1)} s | ${r.model ?? r.error ?? "–"} |`
    );
  }
  md.push("");
  const misses = scored.flatMap((r) => [...r.comparison!.header, ...r.comparison!.lines].filter((f) => !f.ok).map((f) => ({ id: r.id, ...f })));
  if (misses.length) {
    md.push("## Every wrong field", "", "| Document | Field | Expected | Extracted |", "|---|---|---|---|");
    for (const m of misses) md.push(`| ${m.id} | \`${m.field}\` | ${JSON.stringify(m.expected)} | ${JSON.stringify(m.actual)} |`);
    md.push("");
  }
  if (spurious.length) md.push("## Spurious values", "", ...spurious.map((s) => `- ${s}`), "");
  writeFileSync("eval/results.md", md.join("\n"));
  console.log("\n" + md.slice(0, 18).join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
