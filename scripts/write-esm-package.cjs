// scripts/write-esm-package.cjs
// const fs = require('fs');
// const path = require('path');

// const esmDir = path.join(__dirname, '..', 'dist', 'esm');
// fs.mkdirSync(esmDir, { recursive: true });
// fs.writeFileSync(path.join(esmDir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2));
// console.log('✅ wrote dist/esm/package.json { "type": "module" }');

const fs = require('fs');
const { writeFileSync, existsSync } = fs;
const path = require('path');
// import { writeFileSync, existsSync } from "node:fs" ;

// CJS wrapper -> points to transpiled CommonJS
writeFileSync(
  "dist/index.cjs",
  'module.exports = require("./cjs/index.cjs");\n',
  "utf8"
);

const cjsDir = path.join(__dirname, '..', 'dist', 'cjs');
const files1 = fs.readdirSync(cjsDir);

files1.forEach(file => {
  const filePath = path.join(cjsDir, file);
  const fileExt = path.extname(file);
  if (fileExt === '.js') {
    const newFileName = file.replace('.js', '.cjs');
    const newFilePath = path.join(cjsDir, newFileName);
    fs.renameSync(filePath, newFilePath);
  }
});

// ESM wrapper -> re-exports from transpiled ESM
writeFileSync(
  "dist/index.mjs",
  'export * from "./esm/index.mjs";\nexport { default } from "./esm/index.mjs";\n',
  "utf8"
);

const esmDir = path.join(__dirname, '..', 'dist', 'esm');
const files2 = fs.readdirSync(esmDir);

files2.forEach(file => {
  const filePath = path.join(esmDir, file);
  const fileExt = path.extname(file);
  if (fileExt === '.js') {
    const newFileName = file.replace('.js', '.mjs');
    const newFilePath = path.join(esmDir, newFileName);
    fs.renameSync(filePath, newFilePath);
  }
});


// Optional: verify the types entry exists where package.json points
if (!existsSync("dist/types/index.d.ts")) {
  throw new Error("Missing dist/types/index.d.ts - check tsconfig declaration output");
}
console.log("[kvstore] wrote dist/index.cjs and dist/index.mjs");
