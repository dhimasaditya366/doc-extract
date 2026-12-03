import { z } from "zod";

/**
 * The one output contract for invoices, delivery notes and purchase orders.
 * The model must return exactly this shape; anything else is rejected and sent
 * back once for repair (see extract.ts). Numbers are plain JSON numbers (no
 * thousands separators), dates are ISO YYYY-MM-DD, and anything not printed on
 * the document is null — never guessed.
 */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD").refine((s) => !Number.isNaN(Date.parse(s)), "not a real date");

const party = z.object({
  name: z.string().nullable(),
  address: z.string().nullable(),
  tax_id: z.string().nullable(),
});

const lineItem = z.object({
  description: z.string().min(1),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  unit_price: z.number().nullable(),
  amount: z.number().nullable(),
});

export const extractionSchema = z.object({
  doc_type: z.enum(["invoice", "delivery_note", "purchase_order", "other"]),
  doc_number: z.string().nullable(),
  doc_date: isoDate.nullable(),
  due_date: isoDate.nullable(),
  po_number: z.string().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/, "ISO 4217 code, e.g. IDR").nullable(),
  issuer: party,
  recipient: party,
  line_items: z.array(lineItem),
  subtotal: z.number().nullable(),
  tax_amount: z.number().nullable(),
  total: z.number().nullable(),
  delivery: z
    .object({
      vehicle_plate: z.string().nullable(),
      driver_name: z.string().nullable(),
      received_by: z.string().nullable(),
    })
    .nullable(),
  /** Paths of fields the model could not read with confidence, e.g. "doc_date", "line_items[2].quantity". */
  uncertain_fields: z.array(z.string()),
});

export type Extraction = z.infer<typeof extractionSchema>;

/** The shape as the model sees it in the prompt: compact, with a comment per field. */
export const SCHEMA_FOR_PROMPT = `{
  "doc_type": "invoice" | "delivery_note" | "purchase_order" | "other",
  "doc_number": string | null,        // the document's own number (invoice no., surat jalan no., PO no.)
  "doc_date": "YYYY-MM-DD" | null,    // date the document was issued
  "due_date": "YYYY-MM-DD" | null,    // payment due date (invoices only)
  "po_number": string | null,         // a purchase order this document REFERS TO; null on a PO itself
  "currency": "IDR" | "USD" | ... | null,  // ISO 4217; null if the document shows no prices
  "issuer":    { "name": string|null, "address": string|null, "tax_id": string|null },  // company in the letterhead
  "recipient": { "name": string|null, "address": string|null, "tax_id": string|null },  // bill-to / deliver-to / vendor
  "line_items": [ { "description": string, "quantity": number|null, "unit": string|null,
                    "unit_price": number|null, "amount": number|null } ],
  "subtotal": number | null,
  "tax_amount": number | null,        // VAT / PPN / GST amount (0 if printed as 0)
  "total": number | null,
  "delivery": { "vehicle_plate": string|null, "driver_name": string|null, "received_by": string|null } | null,  // delivery notes only, else null
  "uncertain_fields": string[]        // paths you could not read confidently, e.g. ["doc_date", "line_items[1].quantity"]
}`;
