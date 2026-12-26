import { cpSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const srcRoot = resolve(root, "node_modules/pdfjs-dist");
const destRoot = resolve(root, "public/pdfjs");

const copies = [
  { from: resolve(srcRoot, "build/pdf.worker.min.mjs"), to: resolve(destRoot, "pdf.worker.min.mjs") },
  { from: resolve(srcRoot, "cmaps"), to: resolve(destRoot, "cmaps") },
  { from: resolve(srcRoot, "standard_fonts"), to: resolve(destRoot, "standard_fonts") },
  { from: resolve(srcRoot, "wasm"), to: resolve(destRoot, "wasm") },
];

mkdirSync(destRoot, { recursive: true });

for (const { from, to } of copies) {
  if (!existsSync(from)) {
    throw new Error(`Missing pdfjs-dist asset: ${from}`);
  }
  cpSync(from, to, { recursive: true, force: true });
}

console.log("Synced PDF.js worker, cmaps, standard_fonts, and wasm into public/pdfjs/");
