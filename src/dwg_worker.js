/* FastPlanDWG — Background Web Worker for GNU LibreDWG (WASM) & DXF Parsing
 * Runs completely off the UI thread and transfers flat TypedArrays zero-copy.
 * License: GPL-3.0-or-later
 */
import './cad_aci.js';
import './dxf_parser.js';
import './cad_geometry.js';
import { LibreDwg, Dwg_File_Type } from '../vendor/dist/libredwg-web.js';

let libreDwgPromise = null;

function getLibreDwg() {
  if (!libreDwgPromise) {
    libreDwgPromise = LibreDwg.create();
  }
  return libreDwgPromise;
}

function collectTransferables(scene) {
  const list = [];
  if (!scene || !scene.layouts) return list;
  for (const lo of scene.layouts) {
    if (lo.segCoords && lo.segCoords.buffer) list.push(lo.segCoords.buffer);
    if (lo.segLayer && lo.segLayer.buffer) list.push(lo.segLayer.buffer);
    if (lo.segColor && lo.segColor.buffer) list.push(lo.segColor.buffer);
    if (lo.segDash && lo.segDash.buffer) list.push(lo.segDash.buffer);
    if (lo.segWidth && lo.segWidth.buffer) list.push(lo.segWidth.buffer);
    if (lo.circCoords && lo.circCoords.buffer) list.push(lo.circCoords.buffer);
    if (lo.circLayer && lo.circLayer.buffer) list.push(lo.circLayer.buffer);
    if (lo.circColor && lo.circColor.buffer) list.push(lo.circColor.buffer);
    if (lo.circDash && lo.circDash.buffer) list.push(lo.circDash.buffer);
    if (lo.snapCoords && lo.snapCoords.buffer) list.push(lo.snapCoords.buffer);
    if (lo.snapKind && lo.snapKind.buffer) list.push(lo.snapKind.buffer);
    if (lo.snapLayer && lo.snapLayer.buffer) list.push(lo.snapLayer.buffer);
  }
  return list;
}

function detectFileKind(bytes, fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (bytes.length >= 6) {
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (sig.startsWith('AC10') || sig.startsWith('MC0.')) return 'DWG';
  }
  if (bytes.length >= 18) {
    let head = '';
    for (let i = 0; i < 18; i++) head += String.fromCharCode(bytes[i]);
    if (head.startsWith('AutoCAD Binary DXF')) return 'BIN_DXF';
  }
  if (lower.endsWith('.dxf')) return 'DXF';
  if (lower.endsWith('.dwg')) return 'DWG';
  // Heuristic: ASCII DXF starts with whitespace + "0" + newline + "SECTION" or "999"
  const sample = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(256, bytes.length)));
  if (/\bSECTION\b/i.test(sample) && /\b(HEADER|TABLES|ENTITIES)\b/i.test(sample)) return 'DXF';
  return 'DWG';
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  const { jobId, buffer, fileName } = msg;
  try {
    const bytes = new Uint8Array(buffer);
    const kind = detectFileKind(bytes, fileName);
    let db = null;
    let format = kind;

    if (kind === 'DXF') {
      self.postMessage({ jobId, stage: 'parsing', format: 'DXF' });
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      db = globalThis.DxfParser.parseDxfString(text);
    } else {
      self.postMessage({ jobId, stage: 'wasm', format: kind === 'BIN_DXF' ? 'DXF' : 'DWG' });
      const lib = await getLibreDwg();
      self.postMessage({ jobId, stage: 'parsing', format: kind === 'BIN_DXF' ? 'DXF' : 'DWG' });
      const fileType = kind === 'BIN_DXF' ? Dwg_File_Type.DXF : Dwg_File_Type.DWG;
      const dwgPtr = lib.dwg_read_data(buffer, fileType);
      if (!dwgPtr) {
        throw new Error('Could not decode DWG file (unsupported or corrupted file)');
      }
      try {
        db = lib.convert(dwgPtr);
      } finally {
        try { lib.dwg_free(dwgPtr); } catch (_) {}
      }
      format = kind === 'BIN_DXF' ? 'DXF' : 'DWG';
    }

    self.postMessage({ jobId, stage: 'building', format });
    const scene = globalThis.CadGeometry.buildSceneSet(db, { fileName, format });
    db = null;

    const transfers = collectTransferables(scene);
    self.postMessage({ jobId, ok: true, scene }, transfers);
  } catch (err) {
    self.postMessage({
      jobId,
      ok: false,
      error: (err && err.message) ? err.message : String(err || 'Parse error')
    });
  }
};
