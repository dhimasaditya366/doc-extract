import type { Extraction } from "./schema";

/**
 * Field-by-field comparison of an extraction with ground truth. Shared by the
 * eval script and the UI (which shows it when you run a bundled sample).
 *
 * Only fields that are present in the ground truth are scored; a value the
 * model returns where the truth is null is counted separately as "spurious"
 * (a possible hallucination), so empty fields can't inflate accuracy.
 */
export type FieldResult = { field: string; expected: unknown; actual: unknown; ok: boolean };
export type Comparison = {
  header: FieldResult[];
  lines: FieldResult[];
  lineCountOk: boolean;
  spurious: FieldResult[];
  pass: boolean;
};

const HEADER_FIELDS: { path: string; kind: "id" | "text" | "date" | "number" | "enum" }[] = [
  { path: "doc_type", kind: "enum" },
  { path: "doc_number", kind: "id" },
  { path: "doc_date", kind: "date" },
  { path: "due_date", kind: "date" },
  { path: "po_number", kind: "id" },
  { path: "currency", kind: "enum" },
  { path: "issuer.name", kind: "text" },
  { path: "issuer.tax_id", kind: "id" },
  { path: "recipient.name", kind: "text" },
  { path: "subtotal", kind: "number" },
  { path: "tax_amount", kind: "number" },
  { path: "total", kind: "number" },
  { path: "delivery.vehicle_plate", kind: "id" },
  { path: "delivery.driver_name", kind: "text" },
  { path: "delivery.received_by", kind: "text" },
];

const get = (o: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o) ?? null;

/** "PO/KTP/2611-0102 " → "POKTP26110102": separators and case don't change an identifier. */
const normId = (v: unknown) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
/** "PT. Kalimaya  Teknik" → "pt kalimaya teknik" */
const normText = (v: unknown) =>
  String(v)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function sameValue(kind: string, expected: unknown, actual: unknown): boolean {
  if (expected === null) return actual === null;
  if (actual === null || actual === undefined) return false;
  switch (kind) {
    case "number":
      return typeof actual === "number" && Math.abs(actual - Number(expected)) < 0.006;
    case "id":
      return normId(actual) === normId(expected);
    case "text":
      return normText(actual) === normText(expected);
    case "description": {
      // Descriptions: allow small OCR-level differences (quotes, "x" vs "×", spacing): token overlap ≥ 80%.
      const a = new Set(normText(actual).split(" "));
      const e = normText(expected).split(" ");
      return e.filter((t) => a.has(t)).length / e.length >= 0.8;
    }
    default:
      return String(actual) === String(expected);
  }
}

export function compareExtraction(truth: Extraction | Omit<Extraction, "uncertain_fields">, actual: Extraction | null): Comparison {
  const header: FieldResult[] = [];
  const spurious: FieldResult[] = [];
  for (const { path, kind } of HEADER_FIELDS) {
    const e = get(truth, path);
    const a = actual ? get(actual, path) : null;
    if (e === null) {
      if (a !== null && a !== "") spurious.push({ field: path, expected: null, actual: a, ok: false });
      continue;
    }
    header.push({ field: path, expected: e, actual: a, ok: sameValue(kind, e, a) });
  }

  // Line items are compared by position: the order on the page is part of the data.
  const lines: FieldResult[] = [];
  const got = actual?.line_items ?? [];
  truth.line_items.forEach((li, i) => {
    const a = got[i];
    const cells: [keyof typeof li, string][] = [
      ["description", "description"],
      ["quantity", "number"],
      ["unit", "text"],
      ["unit_price", "number"],
      ["amount", "number"],
    ];
    for (const [key, kind] of cells) {
      if (li[key] === null) continue;
      const av = a ? a[key] : null;
      lines.push({ field: `line_items[${i}].${key}`, expected: li[key], actual: av ?? null, ok: sameValue(kind, li[key], av ?? null) });
    }
  });
  const lineCountOk = got.length === truth.line_items.length;
  const pass = Boolean(actual) && lineCountOk && header.every((f) => f.ok) && lines.every((f) => f.ok);
  return { header, lines, lineCountOk, spurious, pass };
}
