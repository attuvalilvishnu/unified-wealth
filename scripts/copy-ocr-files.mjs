// Copies the OCR engine that reads T4 photos into public/tesseract, so phones load it from this
// app and never from a third party. Runs before `next dev` and `next build`; the copies are not
// committed (see .gitignore).
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'tesseract');
const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
];

mkdirSync(out, { recursive: true });
for (const [from, to] of files) {
  const source = join(root, from);
  const target = join(out, to);
  if (!existsSync(source)) {
    console.warn(`copy-ocr-files: ${from} is missing; photos of T4 slips will not be read.`);
    continue;
  }
  if (existsSync(target) && statSync(target).size === statSync(source).size) continue;
  copyFileSync(source, target);
}
