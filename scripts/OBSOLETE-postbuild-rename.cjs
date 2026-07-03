// scripts/postbuild-rename.js
// Merge outputs to the final "dist/" and give Node the filenames it expects.

const fs = require('fs');
const path = require('path');

const dist = path.resolve(__dirname, '..', 'dist');
const cjsDir = path.join(dist, 'cjs');
const esmDir = path.join(dist, 'esm');
const typesDir = path.join(dist, 'types');

function ensureDir(p) { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); }
ensureDir(dist);

// 1) Move CJS main -> index.cjs
const cjsIn = path.join(cjsDir, 'index.js');
const cjsOut = path.join(dist, 'index.cjs');
if (!fs.existsSync(cjsIn)) {
  throw new Error('CJS build missing: ' + cjsIn);
}
fs.copyFileSync(cjsIn, cjsOut);

// 2) Move ESM main -> index.mjs
const esmIn = path.join(esmDir, 'index.js');
const esmOut = path.join(dist, 'index.mjs');
if (!fs.existsSync(esmIn)) {
  throw new Error('ESM build missing: ' + esmIn);
}
fs.copyFileSync(esmIn, esmOut);

// 3) Types -> index.d.ts (generated once from CJS build)
const dtsIn = path.join(typesDir, 'index.d.ts');
const dtsOut = path.join(dist, 'index.d.ts');
if (!fs.existsSync(dtsIn)) {
  throw new Error('Types build missing: ' + dtsIn);
}
fs.copyFileSync(dtsIn, dtsOut);

// 4) Optional: clean intermediate folders
fs.rmSync(cjsDir, { recursive: true, force: true });
fs.rmSync(esmDir, { recursive: true, force: true });
fs.rmSync(typesDir, { recursive: true, force: true });

console.log('postbuild: emitted', path.relative(process.cwd(), cjsOut), ',', path.relative(process.cwd(), esmOut), ',', path.relative(process.cwd(), dtsOut));
