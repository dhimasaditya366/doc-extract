/**
 * Extract one local file from the command line (same pipeline as the API).
 * Usage: npm run extract -- path/to/document.jpg
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { extractDocument } from "../src/lib/extract";
import { checkUpload } from "../src/lib/upload";

const path = process.argv[2];
if (!path) {
  console.error("usage: npm run extract -- <file>");
  process.exit(1);
}
const upload = checkUpload(readFileSync(path));
if (!upload.ok) {
  console.error(upload.error);
  process.exit(1);
}
extractDocument(upload.input, { source: "eval" }).then((r) => {
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.status === "error" || r.status === "invalid" ? 1 : 0);
});
