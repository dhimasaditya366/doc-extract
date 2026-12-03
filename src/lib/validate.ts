import type { Extraction } from "./schema";

/**
 * Deterministic business-rule checks on top of schema validation. The schema
 * says the JSON is well-formed; these say whether the numbers on the document
 * agree with each other. They run in code, not in the model, so they cost
 * nothing and cannot be talked out of a mismatch.
 *
 * A failed check does not mean the extraction is wrong: inv-05 in the samples
 * really has a wrong subtotal. It means a human should look.
 */
export type Flag = {
  code:
    | "line_amount_mismatch" // quantity × unit_price ≠ amount
    | "subtotal_mismatch" // Σ amounts ≠ subtotal
    | "total_mismatch" // subtotal + tax ≠ total
    | "due_before_issue"
    | "missing_required"
    | "model_uncertain";
  field: string;
  message: string;
};

/** Tolerance: half a unit of the smallest printed currency step, plus float noise. */
const close = (a: number, b: number, currency: string | null) => Math.abs(a - b) <= (currency === "IDR" ? 1 : 0.011);

const REQUIRED: Record<Extraction["doc_type"], (keyof Extraction)[]> = {
  invoice: ["doc_number", "doc_date", "total"],
  purchase_order: ["doc_number", "doc_date"],
  delivery_note: ["doc_number", "doc_date"],
  other: [],
};

export function validateExtraction(x: Extraction): Flag[] {
  const flags: Flag[] = [];
  const cur = x.currency;

  x.line_items.forEach((li, i) => {
    if (li.quantity !== null && li.unit_price !== null && li.amount !== null && !close(li.quantity * li.unit_price, li.amount, cur)) {
      flags.push({
        code: "line_amount_mismatch",
        field: `line_items[${i}].amount`,
        message: `${li.quantity} × ${li.unit_price} = ${round(li.quantity * li.unit_price)}, but the line says ${li.amount}`,
      });
    }
  });

  const amounts = x.line_items.map((li) => li.amount);
  if (x.subtotal !== null && amounts.length && amounts.every((a) => a !== null)) {
    const sum = round((amounts as number[]).reduce((s, a) => s + a, 0));
    if (!close(sum, x.subtotal, cur)) {
      flags.push({ code: "subtotal_mismatch", field: "subtotal", message: `Line amounts add up to ${sum}, but the subtotal says ${x.subtotal}` });
    }
  }

  if (x.subtotal !== null && x.total !== null) {
    const expected = round(x.subtotal + (x.tax_amount ?? 0));
    if (!close(expected, x.total, cur)) {
      flags.push({ code: "total_mismatch", field: "total", message: `Subtotal + tax = ${expected}, but the total says ${x.total}` });
    }
  }

  if (x.doc_date && x.due_date && x.due_date < x.doc_date) {
    flags.push({ code: "due_before_issue", field: "due_date", message: `Due date ${x.due_date} is before the document date ${x.doc_date}` });
  }

  for (const key of REQUIRED[x.doc_type]) {
    if (x[key] === null) flags.push({ code: "missing_required", field: key, message: `${key} was not found on the document` });
  }

  for (const field of x.uncertain_fields) {
    flags.push({ code: "model_uncertain", field, message: "The model marked this field as hard to read" });
  }
  return flags;
}

const round = (n: number) => Math.round(n * 100) / 100;
