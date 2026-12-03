# Eval results (2026-12-03)

| Metric | Value |
|---|---|
| Documents × runs | 14 × 3 = 42 |
| Document pass rate (every field + line count correct) | **85.7%** (36/42) |
| Header field accuracy | 99.3% (441/444) |
| Line-item cell accuracy | 99.6% (843/846) |
| Line-item count correct | 42/42 |
| Spurious values (truth is null, model returned something) | 0 |
| Schema-invalid after repair / needed repair | 0 / 0 |
| Deliberate arithmetic error detected | 3/3 |
| Other docs whose extracted numbers add up (no false alarm) | 39/39 |
| Wrong fields that were flagged (uncertain or rule) | 0/6 |
| Latency p50 / p95 | 1.8 s / 4.4 s |
| Avg tokens in → out | 1881 → 607 |
| Est. cost (paid-tier prices) | $0.0181 total, $0.000431 per document |
| Model(s) that answered | gemini-3.5-flash-lite, gemini-3.1-flash-lite (fallback needed: 42/42) |

## Accuracy by field

| Field | Correct | Accuracy |
|---|---|---|
| `doc_type` | 42/42 | 100.0% |
| `doc_number` | 42/42 | 100.0% |
| `doc_date` | 42/42 | 100.0% |
| `due_date` | 18/18 | 100.0% |
| `po_number` | 30/30 | 100.0% |
| `currency` | 30/30 | 100.0% |
| `issuer.name` | 42/42 | 100.0% |
| `issuer.tax_id` | 33/36 | 91.7% |
| `recipient.name` | 42/42 | 100.0% |
| `subtotal` | 30/30 | 100.0% |
| `tax_amount` | 30/30 | 100.0% |
| `total` | 30/30 | 100.0% |
| `delivery.vehicle_plate` | 12/12 | 100.0% |
| `delivery.driver_name` | 12/12 | 100.0% |
| `delivery.received_by` | 6/6 | 100.0% |
| `line.description` | 186/186 | 100.0% |
| `line.quantity` | 183/186 | 98.4% |
| `line.unit` | 186/186 | 100.0% |
| `line.unit_price` | 144/144 | 100.0% |
| `line.amount` | 144/144 | 100.0% |

## Per document

| Document | Status | Pass | Header | Line cells | Arithmetic flags | Uncertain (model) | Wrong fields | Latency | Model |
|---|---|---|---|---|---|---|---|---|---|
| inv-01-clean-en | ok | ✅ | 12/12 | 20/20 | – | – | – | 2.5 s | gemini-3.5-flash-lite |
| inv-01-clean-en | ok | ✅ | 12/12 | 20/20 | – | – | – | 1.8 s | gemini-3.5-flash-lite |
| inv-01-clean-en | ok | ✅ | 12/12 | 20/20 | – | – | – | 2.1 s | gemini-3.5-flash-lite |
| inv-02-faktur-id | ok | ✅ | 12/12 | 15/15 | – | – | – | 1.9 s | gemini-3.5-flash-lite |
| inv-02-faktur-id | ok | ✅ | 12/12 | 15/15 | – | – | – | 1.7 s | gemini-3.5-flash-lite |
| inv-02-faktur-id | ok | ✅ | 12/12 | 15/15 | – | – | – | 1.6 s | gemini-3.5-flash-lite |
| inv-03-photo-skewed | ok | ✅ | 12/12 | 20/20 | – | – | – | 25.6 s | gemini-3.1-flash-lite |
| inv-03-photo-skewed | ok | ✅ | 12/12 | 20/20 | – | – | – | 3.1 s | gemini-3.1-flash-lite |
| inv-03-photo-skewed | ok | ✅ | 12/12 | 20/20 | – | – | – | 2.2 s | gemini-3.1-flash-lite |
| inv-04-two-page | ok | ✅ | 12/12 | 80/80 | – | – | – | 4.1 s | gemini-3.1-flash-lite |
| inv-04-two-page | ok | ✅ | 12/12 | 80/80 | – | – | – | 4.6 s | gemini-3.1-flash-lite |
| inv-04-two-page | ok | ✅ | 12/12 | 80/80 | – | – | – | 4.4 s | gemini-3.1-flash-lite |
| inv-05-math-error | flagged | ✅ | 12/12 | 15/15 | subtotal_mismatch (expected: subtotal_mismatch) | – | – | 1.6 s | gemini-3.5-flash-lite |
| inv-05-math-error | flagged | ✅ | 12/12 | 15/15 | subtotal_mismatch (expected: subtotal_mismatch) | – | – | 1.9 s | gemini-3.5-flash-lite |
| inv-05-math-error | flagged | ✅ | 12/12 | 15/15 | subtotal_mismatch (expected: subtotal_mismatch) | – | – | 1.9 s | gemini-3.5-flash-lite |
| dn-01-surat-jalan | ok | ✅ | 9/9 | 9/9 | – | – | – | 1.8 s | gemini-3.5-flash-lite |
| dn-01-surat-jalan | ok | ✅ | 9/9 | 9/9 | – | – | – | 1.6 s | gemini-3.5-flash-lite |
| dn-01-surat-jalan | ok | ✅ | 9/9 | 9/9 | – | – | – | 1.7 s | gemini-3.5-flash-lite |
| dn-02-handwritten-photo | ok | ✅ | 10/10 | 12/12 | – | – | – | 1.7 s | gemini-3.5-flash-lite |
| dn-02-handwritten-photo | ok | ✅ | 10/10 | 12/12 | – | – | – | 1.9 s | gemini-3.5-flash-lite |
| dn-02-handwritten-photo | ok | ✅ | 10/10 | 12/12 | – | – | – | 1.5 s | gemini-3.5-flash-lite |
| dn-03-lowres-en | ok | ✅ | 8/8 | 9/9 | – | – | – | 2.1 s | gemini-3.5-flash-lite |
| dn-03-lowres-en | ok | ✅ | 8/8 | 9/9 | – | – | – | 1.4 s | gemini-3.5-flash-lite |
| dn-03-lowres-en | ok | ✅ | 8/8 | 9/9 | – | – | – | 1.4 s | gemini-3.5-flash-lite |
| dn-04-handwritten-correction | flagged | ❌ | 10/10 | 11/12 | – | line_items[0].quantity | `line_items[2].quantity` | 2.9 s | gemini-3.5-flash-lite |
| dn-04-handwritten-correction | flagged | ❌ | 10/10 | 11/12 | – | line_items[0].quantity | `line_items[2].quantity` | 1.9 s | gemini-3.5-flash-lite |
| dn-04-handwritten-correction | flagged | ❌ | 10/10 | 11/12 | – | line_items[0].quantity | `line_items[2].quantity` | 1.7 s | gemini-3.5-flash-lite |
| inv-07-extreme-lowres | ok | ❌ | 11/12 | 20/20 | – | – | `issuer.tax_id` | 1.8 s | gemini-3.5-flash-lite |
| inv-07-extreme-lowres | ok | ❌ | 11/12 | 20/20 | – | – | `issuer.tax_id` | 1.6 s | gemini-3.5-flash-lite |
| inv-07-extreme-lowres | ok | ❌ | 11/12 | 20/20 | – | – | `issuer.tax_id` | 1.5 s | gemini-3.5-flash-lite |
| po-01-clean-en | ok | ✅ | 10/10 | 15/15 | – | – | – | 1.7 s | gemini-3.5-flash-lite |
| po-01-clean-en | ok | ✅ | 10/10 | 15/15 | – | – | – | 1.5 s | gemini-3.5-flash-lite |
| po-01-clean-en | ok | ✅ | 10/10 | 15/15 | – | – | – | 1.9 s | gemini-3.5-flash-lite |
| po-02-id-handwritten | ok | ✅ | 10/10 | 15/15 | – | – | – | 1.8 s | gemini-3.5-flash-lite |
| po-02-id-handwritten | ok | ✅ | 10/10 | 15/15 | – | – | – | 1.7 s | gemini-3.5-flash-lite |
| po-02-id-handwritten | ok | ✅ | 10/10 | 15/15 | – | – | – | 1.6 s | gemini-3.5-flash-lite |
| po-03-photo-rotated | ok | ✅ | 10/10 | 20/20 | – | – | – | 2.1 s | gemini-3.5-flash-lite |
| po-03-photo-rotated | ok | ✅ | 10/10 | 20/20 | – | – | – | 1.8 s | gemini-3.5-flash-lite |
| po-03-photo-rotated | ok | ✅ | 10/10 | 20/20 | – | – | – | 1.9 s | gemini-3.5-flash-lite |
| inv-06-receipt | ok | ✅ | 9/9 | 20/20 | – | – | – | 1.4 s | gemini-3.5-flash-lite |
| inv-06-receipt | ok | ✅ | 9/9 | 20/20 | – | – | – | 1.6 s | gemini-3.5-flash-lite |
| inv-06-receipt | ok | ✅ | 9/9 | 20/20 | – | – | – | 1.6 s | gemini-3.5-flash-lite |

## Every wrong field

| Document | Field | Expected | Extracted |
|---|---|---|---|
| dn-04-handwritten-correction | `line_items[2].quantity` | 5 | 65 |
| dn-04-handwritten-correction | `line_items[2].quantity` | 5 | 65 |
| dn-04-handwritten-correction | `line_items[2].quantity` | 5 | 65 |
| inv-07-extreme-lowres | `issuer.tax_id` | "02.468.135.7-432.000" | "02.468.106.7-432.000" |
| inv-07-extreme-lowres | `issuer.tax_id` | "02.468.135.7-432.000" | "02.468.106.7-432.000" |
| inv-07-extreme-lowres | `issuer.tax_id` | "02.468.135.7-432.000" | "02.468.106.7-432.000" |
