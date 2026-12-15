/* FastPlanDWG — Worker Manager with Automatic Main-Thread Fallback
 * License: GPL-3.0-or-later
 */
(function (root) {
  'use strict';

  let worker = null;
  let workerFailed = false;
  let seq = 1;
  const pending = new Map();

  function ensureWorker() {
    if (workerFailed) return null;
    if (worker) return worker;
    try {
      worker = new Worker('src/dwg_worker.js', { type: 'module' });
      worker.onmessage = (ev) => {
        const d = ev.data || {};
        const p = pending.get(d.jobId);
        if (!p) return;
        if (d.stage && !('ok' in d)) {
          if (p.onProgress) p.onProgress(d.stage, d.format);
          return;
        }
        pending.delete(d.jobId);
        if (d.ok) p.resolve(d.scene);
        else p.reject(new Error(d.error || 'DWG parse error'));
      };
      worker.onerror = (err) => {
        workerFailed = true;
        try { worker.terminate(); } catch (_) {}
        worker = null;
        // Retry any in-flight jobs on main thread!
        for (const [id, p] of pending.entries()) {
          pending.delete(id);
          parseOnMainThread(p.backupBuffer, p.fileName, p.onProgress)
            .then(p.resolve, p.reject);
        }
      };
      return worker;
    } catch (_) {
      workerFailed = true;
      return null;
    }
  }

  let mainLibreDwg = null;

  async function parseOnMainThread(arrayBuffer, fileName, onProgress) {
    const bytes = new Uint8Array(arrayBuffer);
    const lower = String(fileName || '').toLowerCase();
    let isDwg = lower.endsWith('.dwg');
    if (bytes.length >= 6) {
      const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
      if (sig.startsWith('AC10') || sig.startsWith('MC0.')) isDwg = true;
    }
    let db = null;
    let format = isDwg ? 'DWG' : 'DXF';
    if (!isDwg) {
      if (onProgress) onProgress('parsing', 'DXF');
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      db = root.DxfParser.parseDxfString(text);
    } else {
      if (onProgress) onProgress('wasm', 'DWG');
      const mod = await import('../vendor/dist/libredwg-web.js');
      if (!mainLibreDwg) mainLibreDwg = await mod.LibreDwg.create();
      if (onProgress) onProgress('parsing', 'DWG');
      const dwgPtr = mainLibreDwg.dwg_read_data(arrayBuffer, mod.Dwg_File_Type.DWG);
      if (!dwgPtr) throw new Error('Could not decode DWG file');
      try {
        db = mainLibreDwg.convert(dwgPtr);
      } finally {
        try { mainLibreDwg.dwg_free(dwgPtr); } catch (_) {}
      }
    }
    if (onProgress) onProgress('building', format);
    return root.CadGeometry.buildSceneSet(db, { fileName, format });
  }

  function parseDrawing(arrayBuffer, fileName, onProgress) {
    const w = ensureWorker();
    if (!w) {
      return parseOnMainThread(arrayBuffer, fileName, onProgress);
    }
    return new Promise((resolve, reject) => {
      const jobId = seq++;
      // The buffer is transferred (and emptied) when posted: every job keeps its own copy until it
      // ends, so a crashed worker can hand ANY job to the main thread, not only the first one
      const backupBuffer = arrayBuffer.slice(0);
      pending.set(jobId, { resolve, reject, onProgress, backupBuffer, fileName });
      try {
        w.postMessage({ jobId, buffer: arrayBuffer, fileName }, [arrayBuffer]);
      } catch (ex) {
        pending.delete(jobId);
        workerFailed = true;
        parseOnMainThread(backupBuffer, fileName, onProgress).then(resolve, reject);
      }
    });
  }

  root.DwgLoader = { parseDrawing };
})(typeof globalThis !== 'undefined' ? globalThis : self);
