import type { ExtractInput } from "./extract";

export const MAX_BYTES = Number(process.env.MAX_UPLOAD_MB || 4) * 1024 * 1024; // Vercel's request body limit is 4.5 MB
export const MAX_PDF_PAGES = 3;

/**
 * Decide the file type from its first bytes, not from the name or the
 * browser-supplied Content-Type, which a client can set to anything.
 */
export function sniffMime(b: Buffer): ExtractInput["mime"] | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (b.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

/**
 * Page count without a PDF library: count "/Type /Page" objects (not "/Pages").
 * Good enough for a limit check; compressed object streams can hide pages, in
 * which case the count is 0 and we fall back to the /Count of the page tree.
 */
export function pdfPageCount(b: Buffer): number {
  const s = b.toString("latin1");
  const pages = s.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  if (pages) return pages;
  const counts = [...s.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  return counts.length ? Math.max(...counts) : 1;
}

export type UploadCheck = { ok: true; input: ExtractInput } | { ok: false; status: number; error: string };

export function checkUpload(bytes: Buffer): UploadCheck {
  if (bytes.length === 0) return { ok: false, status: 400, error: "The file is empty." };
  if (bytes.length > MAX_BYTES) return { ok: false, status: 413, error: `The file is larger than ${MAX_BYTES / 1024 / 1024} MB.` };
  const mime = sniffMime(bytes);
  if (!mime) return { ok: false, status: 415, error: "Only JPEG, PNG, WebP or PDF files are accepted." };
  const pages = mime === "application/pdf" ? pdfPageCount(bytes) : 1;
  if (pages > MAX_PDF_PAGES) return { ok: false, status: 413, error: `PDFs may have at most ${MAX_PDF_PAGES} pages (this one has ${pages}).` };
  return { ok: true, input: { bytes, mime, pages } };
}
