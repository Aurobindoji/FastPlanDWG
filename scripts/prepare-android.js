// Copies exactly the files the app needs into android/app/src/main/assets/www.
// SPDX-License-Identifier: GPL-3.0-or-later

import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const www = join(root, 'android/app/src/main/assets/www');
const engine = join(root, 'node_modules/@mlightcad/libredwg-web');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

const wanted = json(join(root, 'package.json')).dependencies['@mlightcad/libredwg-web'];
const found = json(join(engine, 'package.json')).version;
if (found !== wanted) throw new Error(`LibreDWG ${found} is installed but ${wanted} is required. Run: npm ci`);

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
const files = {
  'index.html': join(root, 'index.html'),
  styles: join(root, 'styles'),
  src: join(root, 'src'),
  'vendor/dist/libredwg-web.js': join(engine, 'dist/libredwg-web.js'),
  'vendor/wasm/libredwg-web.js': join(engine, 'wasm/libredwg-web.js'),
  'vendor/wasm/libredwg-web.wasm': join(engine, 'wasm/libredwg-web.wasm')
};
for (const [to, from] of Object.entries(files)) cpSync(from, join(www, to), { recursive: true });
console.log(`Web files are ready in ${www}`);
