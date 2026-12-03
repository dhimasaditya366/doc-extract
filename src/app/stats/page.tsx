import { Suspense } from "react";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { DAILY_CAP, PER_IP_PER_HOUR } from "@/lib/ratelimit";

export const metadata = { title: "Stats — Doc Extract" };

export default function StatsPage() {
  return (
    <div className="space-y-6">
      <section className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Stats</h1>
        <p className="text-sm text-stone-600">
          Every extraction is logged to <code className="font-mono">extract.request_logs</code>: file type and size, tokens,
          estimated cost, latency, model attempts, validation flags. Files and extracted values are never stored. Costs are
          estimates at paid-tier list prices; the demo itself runs on a free tier.
        </p>
      </section>
      <Suspense fallback={<p className="text-sm text-stone-500">Loading…</p>}>
        <Stats />
      </Suspense>
    </div>
  );
}

async function Stats() {
  await connection(); // always render per request
  const pool = db();
  const [summary, models, flags, recent] = await Promise.all([
    pool.query(`
      select source,
             count(*)::int as total,
             count(*) filter (where created_at > now() - interval '24 hours')::int as last_24h,
             count(*) filter (where status = 'ok')::int as ok,
             count(*) filter (where status = 'flagged')::int as flagged,
             count(*) filter (where status = 'invalid')::int as invalid,
             count(*) filter (where status = 'error')::int as errors,
             count(*) filter (where repaired)::int as repaired,
             percentile_cont(0.5) within group (order by latency_ms) filter (where status in ('ok','flagged')) as p50,
             percentile_cont(0.95) within group (order by latency_ms) filter (where status in ('ok','flagged')) as p95,
             avg(prompt_tokens) filter (where status in ('ok','flagged')) as avg_in,
             avg(completion_tokens) filter (where status in ('ok','flagged')) as avg_out,
             coalesce(sum(cost_usd), 0) as cost,
             avg(cost_usd) filter (where status in ('ok','flagged')) as avg_cost,
             count(*) filter (where cardinality(array(select a from unnest(model_attempts) a where a not like 'repair:%')) > 1)::int as fell_back,
             count(*) filter (where cardinality(model_attempts) > 0)::int as llm_calls
        from extract.request_logs group by source order by source desc`),
    pool.query(`
      select coalesce(model, '(no model answered)') as model, count(*)::int as n,
             (percentile_cont(0.5) within group (order by latency_ms))::int as p50_ms
        from extract.request_logs group by 1 order by n desc`),
    pool.query(`
      select f as code, count(*)::int as n from extract.request_logs, unnest(flags) f group by f order by n desc`),
    pool.query(`
      select created_at, source, status, mime_type, file_bytes, pages, doc_type, line_items, model, latency_ms,
             prompt_tokens, completion_tokens, cost_usd, repaired, flags, model_attempts
        from extract.request_logs order by created_at desc limit 25`),
  ]);

  return (
    <div className="space-y-8">
      <p className="text-xs text-stone-500">
        Limits: {PER_IP_PER_HOUR} extractions / hour / IP, {DAILY_CAP} / day in total, 4 MB per file, PDFs up to 3 pages.
      </p>

      {summary.rows.length === 0 && <p className="text-sm text-stone-500">No requests yet.</p>}
      {summary.rows.map((s) => (
        <section key={s.source} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">{s.source === "web" ? "Live traffic" : "Eval runs"}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Extractions" value={s.total} sub={`${s.last_24h} in last 24 h`} />
            <Tile label="OK / flagged / invalid / error" value={`${s.ok} / ${s.flagged} / ${s.invalid} / ${s.errors}`} />
            <Tile label="Latency p50 / p95" value={`${sec(s.p50)} / ${sec(s.p95)}`} sub="successful extractions" />
            <Tile label="Avg tokens in → out" value={`${int(s.avg_in)} → ${int(s.avg_out)}`} sub="image tokens count as input" />
            <Tile label="Est. cost total" value={usd(s.cost)} />
            <Tile label="Est. cost / document" value={usd(s.avg_cost)} />
            <Tile label="Needed JSON repair" value={`${s.repaired} / ${s.llm_calls}`} sub="schema-invalid first answer" />
            <Tile label="Needed a fallback model" value={`${s.fell_back} / ${s.llm_calls}`} sub="primary busy, rate-limited or timed out" />
          </div>
        </section>
      ))}

      <div className="grid gap-8 md:grid-cols-2">
        <section className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Models</h2>
          <table className="w-full text-left text-xs">
            <thead className="text-stone-500">
              <tr><th className="py-1">Model</th><th>Requests</th><th>p50 latency</th></tr>
            </thead>
            <tbody>
              {models.rows.map((m) => (
                <tr key={m.model} className="border-t border-stone-200">
                  <td className="py-1 font-mono">{m.model}</td><td>{m.n}</td><td>{sec(m.p50_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Validation flags raised</h2>
          {flags.rows.length === 0 ? (
            <p className="text-xs text-stone-500">None yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <tbody>
                {flags.rows.map((f) => (
                  <tr key={f.code} className="border-t border-stone-200">
                    <td className="py-1 font-mono">{f.code}</td><td>{f.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Recent extractions</h2>
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-left font-mono text-[11px]">
            <thead className="text-stone-500">
              <tr>
                <th className="py-1 pr-3">Time (UTC)</th><th className="pr-3">Src</th><th className="pr-3">Status</th><th className="pr-3">File</th>
                <th className="pr-3">Doc / lines</th><th className="pr-3">Model (attempts)</th><th className="pr-3">Latency</th>
                <th className="pr-3">Tok in/out</th><th className="pr-3">Cost</th><th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {recent.rows.map((r, i) => {
                const attempts = (r.model_attempts as string[]).filter((a) => !a.startsWith("repair:"));
                return (
                  <tr key={i} className="border-t border-stone-200">
                    <td className="py-1 pr-3">{new Date(r.created_at).toISOString().slice(5, 19).replace("T", " ")}</td>
                    <td className="pr-3">{r.source}</td>
                    <td className="pr-3">{r.status}{r.repaired && " (repaired)"}</td>
                    <td className="pr-3">{String(r.mime_type).split("/")[1]} {Math.round(r.file_bytes / 1024)} KB{r.pages > 1 && `, ${r.pages} p`}</td>
                    <td className="pr-3">{r.doc_type ?? "–"}{r.line_items !== null && ` / ${r.line_items}`}</td>
                    <td className="pr-3" title={attempts.join(" → ")}>
                      {r.model ?? "–"}
                      {attempts.length > 1 && (
                        <span className="text-amber-700"> ({attempts.length - 1} failed: {attempts.slice(0, -1).map((a) => a.split(":").pop()).join(",")})</span>
                      )}
                    </td>
                    <td className="pr-3">{sec(r.latency_ms)}</td>
                    <td className="pr-3">{r.prompt_tokens}/{r.completion_tokens}</td>
                    <td className="pr-3">{usd(r.cost_usd)}</td>
                    <td>{(r.flags as string[]).join(", ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-3">
      <div className="text-[11px] text-stone-500">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-stone-500">{sub}</div>}
    </div>
  );
}

const sec = (v: number | null) => (v === null ? "–" : `${(Number(v) / 1000).toFixed(1)} s`);
const int = (v: number | null) => (v === null ? "–" : Math.round(Number(v)).toLocaleString("en-US"));
const usd = (v: number | string | null) => (v === null ? "–" : `$${Number(v).toFixed(Number(v) < 0.01 ? 5 : 3)}`);
