/* FastPlanDWG — Stages minimal offline runtime assets into Android assets/www */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WWW = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www');

function cleanDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(srcRel, dstRel) {
  const src = path.join(ROOT, srcRel);
  const dst = path.join(WWW, dstRel || srcRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required asset: ${src}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

cleanDir(WWW);

copyFile('index.html', 'index.html');
copyFile('styles/app.css', 'styles/app.css');

const srcFiles = [
  'src/cad_aci.js',
  'src/dxf_parser.js',
  'src/cad_geometry.js',
  'src/dwg_worker.js',
  'src/dwg_loader.js',
  'src/scene_cache.js',
  'src/cad_renderer.js',
  'src/mobile_app.js'
];
for (const f of srcFiles) copyFile(f, f);

// Stage GNU LibreDWG WASM runtime preserving exact ../wasm/libredwg-web.js relative path
const libPkg = 'node_modules/@mlightcad/libredwg-web';
copyFile(`${libPkg}/dist/libredwg-web.js`, 'vendor/dist/libredwg-web.js');
copyFile(`${libPkg}/wasm/libredwg-web.js`, 'vendor/wasm/libredwg-web.js');
copyFile(`${libPkg}/wasm/libredwg-web.wasm`, 'vendor/wasm/libredwg-web.wasm');

console.log(`[prepare:android] Staged clean FastPlanDWG assets to ${WWW}`);
