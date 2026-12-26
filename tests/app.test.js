// The page, its texts, the painter, and the agreements between page and Android.
// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DotMask, clipLine, paintLayout } from '../src/app/painter.js';
import { TEXTS } from '../src/app/i18n.js';
import { ROOT, entities, sceneOf } from './helpers.js';

const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const html = read('index.html');
const main = read('src/app/main.js');
const java = 'android/app/src/main/java/com/fastplandwg/viewer';
const all = (re, s) => [...s.matchAll(re)].map((m) => m[1]);

test('every element the scripts look up exists once', () => {
  const ids = all(/\sid="([^"]+)"/g, html);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  const used = new Set([...all(/\$\('([^']+)'\)/g, main), ...all(/\bon\('([^']+)'/g, main), ...all(/openSheet\('([^']+)'\)/g, main)]);
  assert.deepEqual([...used].filter((id) => !ids.includes(id)), []);
  const icons = [...all(/href="#(i-[^"]+)"/g, html), ...all(/'#(i-[a-z]+)'/g, main)];
  assert.deepEqual(icons.filter((id) => !ids.includes(id)), []);
});

test('Hindi and English have the same texts, and every used text exists', () => {
  assert.deepEqual(Object.keys(TEXTS.hi).sort(), Object.keys(TEXTS.en).sort());
  for (const key of Object.keys(TEXTS.en)) assert.equal(typeof TEXTS.hi[key], typeof TEXTS.en[key], key);
  const used = [
    ...all(/data-t(?:-hint|-label)?="([^"]+)"/g, html),
    ...all(/\bt\('([A-Za-z_]+)'/g, main),
    ...all(/'(E_[A-Z_]+)'/g, main + read('src/app/loader.js') + read('src/core/parse-drawing.js') + read('src/worker/parse-worker.js')).filter((k) => k !== 'E_CANCELLED')
  ];
  assert.deepEqual([...new Set(used)].filter((k) => !(k in TEXTS.en)), []);
});

test('the page has no inline code or style and may only load its own files', () => {
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)|<style|\sstyle="|\son\w+="/i);
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.doesNotMatch(policy, /unsafe|https?:|\*|data:|blob:/);
  assert.match(policy, /default-src 'none'/);
  for (const file of readdirSync(join(ROOT, 'src/app'))) {
    assert.doesNotMatch(read('src/app', file), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, file);
  }
});

test('page and Android agree on every call', () => {
  const native = read('src/app/native.js');
  const bridge = read(java, 'NativeBridge.java');
  const offered = all(/@JavascriptInterface\s+public \w+ (\w+)\(/g, bridge).sort();
  assert.deepEqual([...new Set(all(/call\('(\w+)'/g, native))].sort(), offered);
  const handlers = all(/^ {6}(\w+): \(/gm, native).sort();
  const called = [...all(/callPage\("(\w+)"/g, read(java, 'MainActivity.java') + read(java, 'UpdateManager.java')), 'back'];
  assert.deepEqual([...new Set(called)].sort(), handlers);
  for (const link of all(/^ {2}\['(\w+)', /gm, main)) assert.match(bridge, new RegExp(`case "${link}":`));
  const client = read(java, 'PageClient.java');
  assert.match(client, /"src\/worker\/parse-worker\.js"/);
  assert.match(client, /"\/drawing\/"/);
});

test('Android settings that keep the app closed to others', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /usesCleartextTraffic="false"/);
  assert.match(manifest, /allowBackup="false"/);
  const exported = all(/<(?:activity|activity-alias|receiver|provider|service)\s+android:name="([^"]+)"[^>]*android:exported="true"/g, manifest);
  assert.ok(exported.length > 0 && exported.every((n) => n === '.MainActivity' || n.startsWith('.Launcher')), String(exported));
  assert.match(manifest, /\\\\\.dwg/);
  assert.doesNotMatch(read('android/app/build.gradle'), /noCompress[^\n]*wasm/);
});

test('one version everywhere and an exact LibreDWG version', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(pkg.dependencies['@mlightcad/libredwg-web'], /^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages['node_modules/@mlightcad/libredwg-web'].version, pkg.dependencies['@mlightcad/libredwg-web']);
  assert.ok(Number.isInteger(pkg.androidVersionCode) && pkg.androidVersionCode > 15);
});

// ---- painter ----

/** Canvas stand-in that writes down what is drawn. */
function recorder() {
  const log = [];
  const state = {};
  return new Proxy({}, {
    get: (_, k) => {
      if (k === 'log') return log;
      if (k in state) return state[k];
      if (k === 'measureText') return (s) => ({ width: s.length * 10 });
      return (...args) => { log.push([k, ...args]); };
    },
    set: (_, k, v) => { state[k] = v; return true; }
  });
}

function paint(scene, { zoom = 1, layout = 0, visible, size = 200 } = {}) {
  const ctx = recorder();
  const env = { scene, visible: visible || new Uint8Array(scene.layers.length).fill(1), colors: scene.colors, mask: new DotMask(size, size) };
  const steps = paintLayout(ctx, scene.layouts[layout], [zoom, 0, 0, -zoom, 0, size], [0, 0, size, size], env, [1, 0, 0, 1, 0, 0]);
  let pauses = 0;
  while (!steps.next().done) pauses++;
  return { log: ctx.log, pauses, count: (name) => ctx.log.filter(([n]) => n === name).length };
}

const line = (x1, y1, x2, y2, layer = '0') => [0, 'LINE', 8, layer, 10, x1, 20, y1, 11, x2, 21, y2];

test('painter: connected lines share one path, hidden layers and far objects are left out', () => {
  const s = sceneOf(entities(0, 'LWPOLYLINE', 8, '0', 90, 4, 10, 0, 20, 0, 10, 50, 20, 0, 10, 50, 20, 50, 10, 0, 20, 50, line(10, 10, 90, 90, 'B'), line(5000, 5000, 6000, 6000)));
  const p = paint(s);
  assert.equal(p.count('moveTo'), 2);
  assert.equal(p.count('lineTo'), 4);
  const b = s.layers.findIndex((l) => l.name === 'B');
  const hidden = new Uint8Array(s.layers.length).fill(1);
  hidden[b] = 0;
  assert.equal(paint(s, { visible: hidden }).count('moveTo'), 1);
});

test('painter: a crowd of specks costs one dot per pixel', () => {
  const specks = [];
  for (let i = 0; i < 20000; i++) specks.push(...line((i % 10) * 10 + (i % 7) * 0.01, 50, (i % 10) * 10 + (i % 7) * 0.01 + 0.05, 50));
  const p = paint(sceneOf(entities(specks)));
  assert.equal(p.count('lineTo'), 0);
  assert.ok(p.count('fillRect') <= 20, `${p.count('fillRect')} dots`);
  assert.ok(p.pauses >= 10, 'a long job gives way to the screen');
});

test('painter: extreme zoom keeps coordinates small', () => {
  const s = sceneOf(entities(line(-1e6, -1e6, 1e6, 1e6), 0, 'CIRCLE', 8, '0', 10, 0, 20, 0, 40, 100));
  const p = paint(s, { zoom: 5000 });
  const numbers = p.log.filter(([n]) => n === 'moveTo' || n === 'lineTo').flatMap(([, ...a]) => a);
  assert.ok(numbers.length >= 4 && numbers.every((v) => Math.abs(v) < 40000), String(Math.max(...numbers.map(Math.abs))));
  assert.equal(p.count('arc'), 0, 'huge arcs are drawn as short lines');
});

test('painter: text lines are placed by their alignment', () => {
  const s = sceneOf(entities(0, 'MTEXT', 8, '0', 10, 50, 20, 50, 40, 10, 71, 7, 1, 'ONE\\PTWO'));
  const [one, two] = paint(s).log.filter(([n]) => n === 'fillText');
  assert.equal(two[3], 0, 'attached at the bottom: the last line stands on the point');
  assert.ok(one[3] < -10);
});

test('painter: abandoning a sheet half-way leaves the clip', () => {
  const ctx = recorder();
  const many = [];
  for (let i = 0; i < 9000; i++) many.push(...line(i % 100, 0, i % 100, 90));
  const s = sceneOf(entities(many, line(0, 0, 100, 0), 67, 1,
    0, 'VIEWPORT', 8, '0', 67, 1, 10, 50, 20, 50, 40, 100, 41, 100, 68, 1, 69, 2, 12, 50, 22, 50, 45, 100));
  const env = { scene: s, visible: new Uint8Array(s.layers.length).fill(1), colors: s.colors, mask: new DotMask(200, 200) };
  const steps = paintLayout(ctx, s.layouts[1], [1, 0, 0, -1, 0, 200], [0, 0, 200, 200], env, [1, 0, 0, 1, 0, 0]);
  assert.equal(steps.next().done, false);
  steps.return();
  const names = ctx.log.map(([n]) => n);
  assert.equal(names.filter((n) => n === 'save').length, 1);
  assert.equal(names.filter((n) => n === 'restore').length, 1);
});

test('clipLine', () => {
  const out = [0, 0, 0, 0];
  assert.equal(clipLine(-10, 5, 20, 5, [0, 0, 10, 10], out), true);
  assert.deepEqual(out, [0, 5, 10, 5]);
  assert.equal(clipLine(-10, 20, 20, 20, [0, 0, 10, 10], out), false);
});
