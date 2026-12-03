import manifest from "../../public/samples/manifest.json";
import { MAX_BYTES, MAX_PDF_PAGES } from "@/lib/upload";
import { PER_IP_PER_HOUR } from "@/lib/ratelimit";
import Extractor from "./extractor";

export default function Home() {
  const samples = manifest.map(({ id, file, truth, doc_type, notes }) => ({ id, file, truth, docType: doc_type, notes }));
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Business document → validated JSON</h1>
        <p className="text-sm text-stone-600">
          Upload a photo or PDF of an <b>invoice</b>, <b>delivery note (surat jalan)</b> or <b>purchase order</b>. A vision model
          transcribes it into a fixed JSON schema; the server validates the JSON (one repair retry if it&apos;s invalid) and then
          checks the arithmetic: line amounts, subtotal, tax and total. Fields the model couldn&apos;t read confidently are flagged.
        </p>
        <p className="text-xs text-stone-500">
          JPEG, PNG, WebP or PDF (≤ {MAX_PDF_PAGES} pages), up to {MAX_BYTES / 1024 / 1024} MB · {PER_IP_PER_HOUR} extractions per hour ·
          large photos are downscaled in your browser before upload.
        </p>
      </section>
      <Extractor samples={samples} />
    </div>
  );
}
