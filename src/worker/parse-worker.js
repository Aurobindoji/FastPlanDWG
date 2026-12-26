// FastPlanDWG: background parser. Untrusted drawings are only ever decoded in here, away from the
// page and its Android bridge.
// SPDX-License-Identifier: GPL-3.0-or-later

import { parseDrawing, trimLibreDwg } from '../core/parse-drawing.js';
import { sceneBuffers } from '../core/scene-builder.js';
import { cacheKey, readScene, writeScene } from './scene-cache.js';

let engine = null;

function loadLibreDwg() {
  engine ||= (async () => {
    const mod = await import('../../vendor/dist/libredwg-web.js');
    const lib = await mod.LibreDwg.create();
    return { lib: trimLibreDwg(lib, mod.Dwg_Object_Type), types: mod.Dwg_File_Type };
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

self.onmessage = async ({ data }) => {
  if (data.type === 'warm') {
    loadLibreDwg().catch(() => {});
    return;
  }
  const { id, buffer, name } = data;
  const started = performance.now();
  try {
    const key = await cacheKey(buffer);
    let scene = await readScene(key);
    const cached = Boolean(scene);
    if (cached) scene.meta.fileName = name;
    else {
      scene = await parseDrawing(buffer, name, loadLibreDwg, (stage, format) => {
        self.postMessage({ id, stage, format });
      });
      await writeScene(key, scene);
    }
    self.postMessage({ id, scene, cached, ms: Math.round(performance.now() - started) }, sceneBuffers(scene));
  } catch (err) {
    const message = String(err?.message || err);
    const memory = /memory|allocation/i.test(message);
    self.postMessage({ id, error: memory ? 'E_MEMORY' : /^E_[A-Z_]+$/.test(message) ? message : 'E_DECODE', detail: message });
  }
};
