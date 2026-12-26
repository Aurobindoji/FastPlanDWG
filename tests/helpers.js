// SPDX-License-Identifier: GPL-3.0-or-later
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseDxf } from '../src/core/dxf-parser.js';
import { buildScene } from '../src/core/scene-builder.js';
import { fromLibreDwg } from '../src/core/model.js';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const encode = (s) => new TextEncoder().encode(s);

/** Group codes and values (nested arrays allowed) -> DXF bytes. */
export const dxf = (...pairs) => encode(pairs.flat(9).join('\n') + '\n');

/** A DXF with only an ENTITIES section. */
export const entities = (...pairs) => dxf(0, 'SECTION', 2, 'ENTITIES', pairs, 0, 'ENDSEC', 0, 'EOF');

export const sceneOf = (bytes) => buildScene(parseDxf(bytes), 'test.dxf');
export const modelOf = (...pairs) => sceneOf(entities(...pairs)).layouts[0];

/** Scene of a hand-made LibreDWG database. */
export const dwgScene = (db) => buildScene(fromLibreDwg(db, 'DWG', 'AC1027'), 'test.dwg');

/** [[x1, y1, x2, y2], ...] or [[cx, cy, r, start, sweep], ...] */
export function rows(table, stride) {
  const out = [];
  for (let i = 0; i < table.count; i++) out.push(Array.from(table.data.subarray(i * stride, (i + 1) * stride)));
  return out;
}
export const segments = (layout) => rows(layout.segs, 4);
export const arcs = (layout) => rows(layout.arcs, 5);

export function texts(layout) {
  const { count, strings, data, align } = layout.texts;
  return Array.from({ length: count }, (_, i) => {
    const [x, y, h, rot, wide, tall, fit] = data.subarray(i * 7, i * 7 + 7);
    return { text: strings[i], x, y, h, rot, wide, tall, fit, ha: align[i] & 3, va: align[i] >> 2 };
  });
}

export const colorOf = (scene, style) => scene.colors[scene.styles.color[style]];
/** Style number of the first primitive of a table. */
export const firstStyle = (table) => table.styleChunks.findIndex((v) => v > 0) - 1;

export async function libreDwg() {
  const base = join(ROOT, 'node_modules/@mlightcad/libredwg-web');
  const mod = await import(pathToFileURL(join(base, 'dist/libredwg-web.js')).href);
  return { mod, lib: await mod.LibreDwg.create(join(base, 'wasm')) };
}

export const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
