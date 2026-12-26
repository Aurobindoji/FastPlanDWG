// FastPlanDWG: file bytes -> scene.
// SPDX-License-Identifier: GPL-3.0-or-later

import { parseDxf } from './dxf-parser.js';
import { fromLibreDwg } from './model.js';
import { buildScene } from './scene-builder.js';

/** 'DWG', 'DXF', 'BINARY_DXF', or null when the bytes are neither. */
export function detectFormat(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 22));
  if (/^(AC10\d\d|AC1\.\d|AC2\.\d|MC0\.0)/.test(head)) return 'DWG';
  if (head.startsWith('AutoCAD Binary DXF')) return 'BINARY_DXF';
  const text = new TextDecoder('utf-8').decode(bytes.subarray(0, 8192));
  return /(^|[\r\n])[ \t]*0[ \t]*\r?\n[ \t]*SECTION[ \t]*\r?\n/i.test(text) ? 'DXF' : null;
}

// Parts of a DWG the viewer never uses. Skipping them saves a call into WASM per entity / object.
const UNUSED_OBJECTS = [
  'APPID', 'DIMSTYLE', 'STYLE', 'VPORT', 'DICTIONARY', 'GROUP', 'IMAGEDEF', 'LAYERFILTER', 'LAYER_INDEX',
  'MLEADERSTYLE', 'SPATIAL_FILTER', 'XRECORD', 'ASSOCNETWORK', 'ASSOCACTION', 'ASSOCDEPENDENCY',
  'ASSOCARRAYACTIONBODY', 'ASSOCVERTEXACTIONPARAM', 'ASSOCEDGEACTIONPARAM'
];

/** Makes one LibreDWG instance skip what the viewer does not need. */
export function trimLibreDwg(lib, objectTypes) {
  const nothing = Object.freeze({ absolute_ref: 0 });
  lib.dwg_bmp = () => null;
  lib.dwg_entity_block_header_get_preview = () => null;
  lib.dwg_object_entity_get_xdata = () => undefined;
  lib.dwg_object_entity_get_xdicobjhandle_object = () => nothing;
  lib.dwg_object_entity_get_line_weight = () => 0;
  lib.dwg_object_entity_get_ltype_scale = () => 1;
  const unused = new Set(UNUSED_OBJECTS.map((n) => objectTypes[`DWG_TYPE_${n}`]).filter((v) => v !== undefined));
  const fixedType = lib.dwg_object_get_fixedtype.bind(lib);
  lib.dwg_object_get_fixedtype = (ptr) => {
    const t = fixedType(ptr);
    return unused.has(t) ? -1 : t;
  };
  return lib;
}

/**
 * loadLibreDwg: async () => ({ lib, types }) and is only called for DWG and binary DXF.
 * onStage(stage, format): 'engine' | 'reading' | 'building'
 */
export async function parseDrawing(buffer, fileName, loadLibreDwg, onStage = () => {}) {
  const bytes = new Uint8Array(buffer);
  if (!bytes.length) throw new Error('E_EMPTY');
  const kind = detectFormat(bytes);
  if (!kind) throw new Error('E_NOT_CAD');
  let model;
  if (kind === 'DXF') {
    onStage('reading', 'DXF');
    model = parseDxf(bytes);
  } else {
    const format = kind === 'DWG' ? 'DWG' : 'DXF';
    onStage('engine', format);
    const { lib, types } = await loadLibreDwg();
    onStage('reading', format);
    const ptr = lib.dwg_read_data(buffer, kind === 'DWG' ? types.DWG : types.DXF);
    if (!ptr) throw new Error('E_DECODE');
    let db;
    try { db = lib.convert(ptr); } finally { lib.dwg_free(ptr); }
    model = fromLibreDwg(db, 'DWG', kind === 'DWG' ? String.fromCharCode(...bytes.subarray(0, 6)) : '');
    model.format = 'DWG';   // LibreDWG's field conventions, whatever the file was
    model.shownFormat = format;
  }
  onStage('building', kind === 'DWG' ? 'DWG' : 'DXF');
  const scene = buildScene(model, fileName);
  if (model.shownFormat) scene.meta.format = model.shownFormat;
  if (scene.layouts.every((l) => l.empty)) {
    // Every healthy DWG has at least layer 0; without any layer LibreDWG could not make sense of it.
    throw new Error(kind === 'DWG' && !model.layers.length ? 'E_DECODE' : 'E_NO_CONTENT');
  }
  return scene;
}
