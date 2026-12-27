import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const srcRoot = resolve(root, "node_modules/pdfjs-dist");
const destRoot = resolve(root, "public/pdfjs");

const copies = [
  { from: resolve(srcRoot, "build/pdf.worker.min.mjs"), to: resolve(destRoot, "pdf.worker.min.mjs"), always: true },
  { from: resolve(srcRoot, "cmaps"), to: resolve(destRoot, "cmaps"), always: false },
  { from: resolve(srcRoot, "standard_fonts"), to: resolve(destRoot, "standard_fonts"), always: false },
  { from: resolve(srcRoot, "wasm"), to: resolve(destRoot, "wasm"), always: false },
];

mkdirSync(destRoot, { recursive: true });

for (const { from, to, always } of copies) {
  if (!existsSync(from)) {
    throw new Error(`Missing pdfjs-dist asset: ${from}`);
  }
  if (always || !existsSync(to)) {
    cpSync(from, to, { recursive: true, force: true });
  }
}

// 1) In Catalog.getPageDict(pageIndex), only prefetch top-level /Pages/Kids
//    entries at indices <= pageIndex (so opening Page 1 fetches only Page 1
//    instead of all 167+ pages across a 70 MB PDF, while jumping to page N
//    still resolves indices 0..N in parallel).
// 2) In checkLastPage(recoveryMode), skip fetching the very last page on
//    initial open when /Count is already a valid integer.
const workerPath = resolve(destRoot, "pdf.worker.min.mjs");
const workerSrc = readFileSync(workerPath, "utf8");

const eagerPrefetchPattern =
  /async getPageDict\((\w+)\)\{([\s\S]*?)for\(let (\w+)=(\w+)\.length-1;\3>=0;\3--\)\{const (\w+)=\4\[\3\];(\w+)\.push\(\5\);(\w+)===this\.toplevelPagesDict&&\5 instanceof Ref&&!(\w+)\.has\(\5\)&&\8\.put\(\5,(\w+)\.fetchAsync\(\5\)\)\}/;
let patchedWorkerSrc = workerSrc.replace(
  eagerPrefetchPattern,
  (_match, pageIdxParam, bodyPrefix, idxVar, kidsVar, itemVar, queueVar, nodeVar, cacheVar, xrefVar) => {
    const safeIdx = `_${idxVar}Idx`;
    return (
      `async getPageDict(${pageIdxParam}){${bodyPrefix}` +
      `for(let ${safeIdx}=${kidsVar}.length-1;${safeIdx}>=0;${safeIdx}--){` +
      `const ${itemVar}=${kidsVar}[${safeIdx}];` +
      `${queueVar}.push(${itemVar});` +
      `${nodeVar}===this.toplevelPagesDict&&${safeIdx}<=${pageIdxParam}&&${itemVar} instanceof Ref&&!${cacheVar}.has(${itemVar})&&${cacheVar}.put(${itemVar},${xrefVar}.fetchAsync(${itemVar}))}`
    );
  },
);
if (patchedWorkerSrc === workerSrc) {
  throw new Error("Could not locate eager toplevelPagesDict prefetch pattern in pdf.worker.min.mjs");
}

const checkLastPagePattern =
  /async checkLastPage\((\w+)=!1\)\{([\s\S]*?)if\((\w+)<=1\)return;await this\.getPage\(\3-1\)/;
const beforeLastPage = patchedWorkerSrc;
patchedWorkerSrc = patchedWorkerSrc.replace(
  checkLastPagePattern,
  (_match, recoveryParam, bodyPrefix, countVar) =>
    `async checkLastPage(${recoveryParam}=!1){${bodyPrefix}if(${countVar}<=1||!${recoveryParam})return;await this.getPage(${countVar}-1)`,
);
if (patchedWorkerSrc === beforeLastPage) {
  throw new Error("Could not locate checkLastPage pattern in pdf.worker.min.mjs");
}

writeFileSync(workerPath, patchedWorkerSrc, "utf8");

console.log("Synced and patched PDF.js worker, cmaps, standard_fonts, and wasm into public/pdfjs/");
