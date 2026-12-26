// FastPlanDWG: ASCII DXF -> drawing model (see model.js for its shape).
// Entity field names follow LibreDWG's converter, so both formats share one scene builder.
// SPDX-License-Identifier: GPL-3.0-or-later

import { DxfReader } from './dxf-reader.js';
import { createModel, addBlock } from './model.js';

const RAD = Math.PI / 180;
const pt = () => ({ x: 0, y: 0, z: 0 });
const last = (list) => list[list.length - 1];

/** Handler for codes like 10/20/30: writes x, y, z of e[key] (made when first seen). */
function setPoint(e, key, base, r) {
  const p = e[key] || (e[key] = pt());
  const axis = (r.code - base) / 10;
  if (axis === 0) p.x = r.num(); else if (axis === 1) p.y = r.num(); else p.z = r.num();
}

function textCodes(e, r) {
  switch (r.code) {
    case 1: e.text = r.text(); break;
    case 10: case 20: setPoint(e, 'startPoint', 10, r); break;
    case 30: e.elevation = r.num(); break;
    case 11: case 21: setPoint(e, 'endPoint', 11, r); break;
    case 40: e.textHeight = r.num(); break;
    case 41: e.xScale = r.num(); break;
    case 50: e.rotation = r.num() * RAD; break;
    case 71: e.generationFlag = r.int(); break;
    case 72: e.halign = r.int(); break;
    default: return false;
  }
  return true;
}

function attribCodes(e, r) {
  if (textCodes(e, r)) return;
  if (r.code === 70) e.flags = r.int();
  else if (r.code === 74) e.valign = r.int();   // 73 is the field length here
}

function cornerCodes(e, r) {
  const c = r.code;
  if (c >= 10 && c <= 33) {
    const i = c % 10;
    if (i < 4) setPoint(e, `corner${i + 1}`, 10 + i, r);
  } else if (c === 70) e.flag = r.int();
}

function roundCodes(e, r) {
  switch (r.code) {
    case 10: case 20: setPoint(e, 'center', 10, r); break;
    case 30: e.elevation = r.num(); break;
    case 40: e.radius = r.num(); break;
    case 50: e.startAngle = r.num() * RAD; break;
    case 51: e.endAngle = r.num() * RAD; break;
    default:
  }
}

function hatchCodes(e, r) {
  const c = r.code;
  const s = e.scan;
  if (s.part === 'head') {
    if (c === 30) e.elevation = r.num();
    else if (c === 70) e.solidFill = r.int();
    else if (c === 91) s.part = 'paths';
    return;
  }
  if (s.part === 'tail') {
    const d = last(e.definitionLines);
    if (c === 53) e.definitionLines.push({ angle: r.num() * RAD, base: pt(), offset: pt(), dashLengths: [] });
    else if (c === 98 || c === 47) s.part = 'done';
    else if (d) {
      if (c === 43) d.base.x = r.num();
      else if (c === 44) d.base.y = r.num();
      else if (c === 45) d.offset.x = r.num();
      else if (c === 46) d.offset.y = r.num();
      else if (c === 49) d.dashLengths.push(r.num());
    }
    return;
  }
  if (s.part !== 'paths') return;
  if (c === 75) { s.part = 'tail'; return; }   // hatch style: always follows the last path
  if (c === 92) {
    const flag = r.int();
    s.poly = Boolean(flag & 2);
    s.edge = null;
    e.boundaryPaths.push(s.poly ? { isClosed: true, vertices: [] } : { edges: [] });
    return;
  }
  const path = last(e.boundaryPaths);
  if (!path) return;
  if (s.poly) {
    const v = last(path.vertices);
    if (c === 73) path.isClosed = r.int() !== 0;
    else if (c === 10) path.vertices.push({ x: r.num(), y: 0, bulge: 0 });
    else if (c === 20 && v) v.y = r.num();
    else if (c === 42 && v) v.bulge = r.num();
    return;
  }
  if (c === 72 || (c === 97 && !(s.edge && s.edge.type === 4 && !s.edge.fitSeen))) {
    s.edge = c === 72 ? { type: r.int() } : null;
    if (s.edge) {
      if (s.edge.type === 4) Object.assign(s.edge, { controlPoints: [], fitDatum: [], knots: [] });
      path.edges.push(s.edge);
    }
    return;
  }
  const g = s.edge;
  if (!g) return;
  if (g.type === 4) {
    switch (c) {
      case 94: g.degree = r.int(); break;
      case 97: g.fitSeen = true; break;
      case 40: g.knots.push(r.num()); break;
      case 10: g.controlPoints.push({ x: r.num(), y: 0 }); break;
      case 20: if (g.controlPoints.length) last(g.controlPoints).y = r.num(); break;
      case 42: if (g.controlPoints.length) last(g.controlPoints).weight = r.num(); break;
      case 11: g.fitDatum.push({ x: r.num(), y: 0 }); break;
      case 21: if (g.fitDatum.length) last(g.fitDatum).y = r.num(); break;
      default:
    }
    return;
  }
  switch (c) {
    case 10: case 20: setPoint(g, g.type === 1 ? 'start' : 'center', 10, r); break;
    case 11: case 21: setPoint(g, 'end', 11, r); break;
    case 40: if (g.type === 2) g.radius = r.num(); else g.lengthOfMinorAxis = r.num(); break;
    case 50: g.startAngle = r.num() * RAD; break;
    case 51: g.endAngle = r.num() * RAD; break;
    case 73: g.isCCW = r.int() !== 0; break;
    default:
  }
}

// Leader geometry sits in nested "CONTEXT_DATA{ LEADER{ LEADER_LINE{" groups that reuse codes.
function mleaderCodes(e, r) {
  const c = r.code;
  const s = e.scan;
  if (c >= 300 && c <= 305) {
    const v = r.text().trim();
    if (v === 'CONTEXT_DATA{') s.depth = 1;
    else if (v === 'LEADER{') { s.depth = 2; e.leaderSections.push({ leaderLines: [] }); }
    else if (v === 'LEADER_LINE{') { s.depth = 3; last(e.leaderSections)?.leaderLines.push({ vertices: [] }); }
    else if (v === '}') s.depth = Math.max(0, s.depth - 1);
    else if (c === 304 && s.depth === 1) e.textContent = r.text();
    return;
  }
  const section = last(e.leaderSections);
  if (s.depth === 1) {
    if (c === 41) e.textHeight = r.num();
    else if (c === 42) e.textRotation = r.num();
    else if (c === 43) e.textWidth = r.num();
    else if (c === 171) e.textAttachmentPoint = r.int();
    else if (c === 12 || c === 22) setPoint(e, 'textAnchor', 12, r);
    else if (c === 13 || c === 23) setPoint(e, 'textDirection', 13, r);
  } else if (s.depth === 2 && section) {
    if (c === 10 || c === 20) setPoint(section, 'lastLeaderLinePoint', 10, r);
    else if (c === 11 || c === 21) setPoint(section, 'doglegVector', 11, r);
    else if (c === 40) section.doglegLength = r.num();
  } else if (s.depth === 3 && section) {
    const line = last(section.leaderLines);
    if (c === 10) line?.vertices.push({ x: r.num(), y: 0 });
    else if (c === 20 && line?.vertices.length) last(line.vertices).y = r.num();
  }
}

// type -> [fresh fields, group code handler]
const TYPES = {
  LINE: [null, (e, r) => {
    const c = r.code;
    if (c === 10 || c === 20) setPoint(e, 'startPoint', 10, r);
    else if (c === 11 || c === 21) setPoint(e, 'endPoint', 11, r);
  }],
  LWPOLYLINE: [() => ({ flag: 0, vertices: [] }), (e, r) => {
    const v = last(e.vertices);
    switch (r.code) {
      case 10: e.vertices.push({ x: r.num(), y: 0, bulge: 0 }); break;
      case 20: if (v) v.y = r.num(); break;
      case 40: if (v) v.startWidth = r.num(); break;
      case 41: if (v) v.endWidth = r.num(); break;
      case 42: if (v) v.bulge = r.num(); break;
      case 43: e.constantWidth = r.num(); break;
      case 38: e.elevation = r.num(); break;
      case 70: e.flag = r.int(); break;
      default:
    }
  }],
  POLYLINE: [() => ({ flag: 0, vertices: [] }), (e, r) => {
    switch (r.code) {
      case 30: e.elevation = r.num(); break;
      case 40: e.startWidth = r.num(); break;
      case 41: e.endWidth = r.num(); break;
      case 70: e.flag = r.int(); break;
      case 71: e.meshM = r.int(); break;
      case 72: e.meshN = r.int(); break;
      default:
    }
  }],
  VERTEX: [() => ({ x: 0, y: 0, bulge: 0, flag: 0 }), (e, r) => {
    switch (r.code) {
      case 10: e.x = r.num(); break;
      case 20: e.y = r.num(); break;
      case 40: e.startWidth = r.num(); break;
      case 41: e.endWidth = r.num(); break;
      case 42: e.bulge = r.num(); break;
      case 70: e.flag = r.int(); break;
      case 71: e.polyfaceIndex0 = r.int(); break;
      case 72: e.polyfaceIndex1 = r.int(); break;
      case 73: e.polyfaceIndex2 = r.int(); break;
      case 74: e.polyfaceIndex3 = r.int(); break;
      default:
    }
  }],
  ARC: [null, roundCodes],
  CIRCLE: [null, roundCodes],
  ELLIPSE: [null, (e, r) => {
    switch (r.code) {
      case 10: case 20: setPoint(e, 'center', 10, r); break;
      case 11: case 21: case 31: setPoint(e, 'majorAxisEndPoint', 11, r); break;
      case 40: e.axisRatio = r.num(); break;
      case 41: e.startAngle = r.num(); break;
      case 42: e.endAngle = r.num(); break;
      default:
    }
  }],
  SPLINE: [() => ({ flag: 0, degree: 3, knots: [], weights: [], controlPoints: [], fitPoints: [] }), (e, r) => {
    switch (r.code) {
      case 70: e.flag = r.int(); break;
      case 71: e.degree = r.int(); break;
      case 40: e.knots.push(r.num()); break;
      case 41: e.weights.push(r.num()); break;
      case 10: e.controlPoints.push({ x: r.num(), y: 0 }); break;
      case 20: if (e.controlPoints.length) last(e.controlPoints).y = r.num(); break;
      case 11: e.fitPoints.push({ x: r.num(), y: 0 }); break;
      case 21: if (e.fitPoints.length) last(e.fitPoints).y = r.num(); break;
      default:
    }
  }],
  TEXT: [() => ({ text: '' }), (e, r) => { if (!textCodes(e, r) && r.code === 73) e.valign = r.int(); }],
  ATTRIB: [() => ({ text: '', flags: 0 }), attribCodes],
  ATTDEF: [() => ({ text: '', flags: 0 }), attribCodes],
  MTEXT: [() => ({ text: '' }), (e, r) => {
    switch (r.code) {
      case 1: case 3: e.text += r.text(); break;
      case 10: case 20: setPoint(e, 'insertionPoint', 10, r); break;
      case 11: case 21: setPoint(e, 'direction', 11, r); break;
      case 40: e.textHeight = r.num(); break;
      case 41: e.rectWidth = r.num(); break;
      case 50: e.rotation = r.num() * RAD; break;
      case 71: e.attachmentPoint = r.int(); break;
      default:
    }
  }],
  INSERT: [() => ({ name: '', attribs: [] }), (e, r) => {
    switch (r.code) {
      case 2: e.name = r.name(); break;
      case 10: case 20: setPoint(e, 'insertionPoint', 10, r); break;
      case 30: e.elevation = r.num(); break;
      case 41: e.xScale = r.num(); break;
      case 42: e.yScale = r.num(); break;
      case 44: e.columnSpacing = r.num(); break;
      case 45: e.rowSpacing = r.num(); break;
      case 50: e.rotation = r.num() * RAD; break;
      case 70: e.columnCount = r.int(); break;
      case 71: e.rowCount = r.int(); break;
      default:
    }
  }],
  SOLID: [null, cornerCodes],
  TRACE: [null, cornerCodes],
  '3DFACE': [null, cornerCodes],
  DIMENSION: [() => ({ name: '' }), (e, r) => {
    switch (r.code) {
      case 1: e.text = r.text(); break;
      case 2: e.name = r.name(); break;
      case 11: case 21: setPoint(e, 'textPoint', 11, r); break;
      case 13: case 23: setPoint(e, 'subDefinitionPoint1', 13, r); break;
      case 14: case 24: setPoint(e, 'subDefinitionPoint2', 14, r); break;
      case 42: e.measurement = r.num(); break;
      case 53: e.textRotation = r.num() * RAD; break;
      default:
    }
  }],
  ACAD_TABLE: [() => ({ name: '' }), (e, r) => {
    const c = r.code;
    if (c === 2 && !e.name) e.name = r.name();
    else if (c === 10 || c === 20) setPoint(e, 'startPoint', 10, r);
    else if (c === 11 || c === 21) setPoint(e, 'directionVector', 11, r);
  }],
  LEADER: [() => ({ vertices: [] }), (e, r) => {
    if (r.code === 10) e.vertices.push({ x: r.num(), y: 0 });
    else if (r.code === 20 && e.vertices.length) last(e.vertices).y = r.num();
    else if (r.code === 72) e.isSpline = r.int() === 1;
  }],
  MULTILEADER: [() => ({ leaderSections: [], scan: { depth: 0 } }), mleaderCodes],
  MLINE: [() => ({ flags: 0, vertices: [] }), (e, r) => {
    const v = last(e.vertices);
    switch (r.code) {
      case 71: e.flags = r.int(); break;
      case 11: e.vertices.push({ vertex: { x: r.num(), y: 0 }, miterDirection: pt(), lines: [] }); break;
      case 21: if (v) v.vertex.y = r.num(); break;
      case 13: if (v) v.miterDirection.x = r.num(); break;
      case 23: if (v) v.miterDirection.y = r.num(); break;
      case 74: if (v) v.lines.push({ segmentParams: [] }); break;
      case 41: if (v?.lines.length) last(v.lines).segmentParams.push(r.num()); break;
      default:
    }
  }],
  POINT: [null, (e, r) => { if (r.code === 10 || r.code === 20) setPoint(e, 'position', 10, r); }],
  HATCH: [() => ({ solidFill: 0, boundaryPaths: [], definitionLines: [], scan: { part: 'head' } }), hatchCodes],
  VIEWPORT: [() => ({ viewportId: 0, status: 1, frozenLayerIds: [] }), (e, r) => {
    switch (r.code) {
      case 10: case 20: setPoint(e, 'viewportCenter', 10, r); break;
      case 12: case 22: setPoint(e, 'displayCenter', 12, r); break;
      case 16: case 26: case 36: setPoint(e, 'viewDirection', 16, r); break;
      case 17: case 27: case 37: setPoint(e, 'targetPoint', 17, r); break;
      case 40: e.width = r.num(); break;
      case 41: e.height = r.num(); break;
      case 45: e.viewHeight = r.num(); break;
      case 51: e.viewTwistAngle = r.num() * RAD; break;
      case 68: e.status = r.int(); break;
      case 69: e.viewportId = r.int(); break;
      case 331: case 341: e.frozenLayerIds.push(r.word()); break;
      default:
    }
  }]
};
TYPES.MLEADER = TYPES.MULTILEADER;

function skipToZero(r) {
  while (r.next()) if (r.code === 0) return true;
  return false;
}

/** Reads one entity after its "0 / TYPE" pair; stops on the next code 0. Null = not supported. */
function readEntity(r, type) {
  const spec = TYPES[type];
  if (!spec) { skipToZero(r); return null; }
  const e = Object.assign({ type, layer: '0' }, spec[0] ? spec[0]() : null);
  const handler = spec[1];
  let inGroup = false;
  while (r.next()) {
    const c = r.code;
    if (c === 0) break;
    if (c === 102) { inGroup = r.text().trim().startsWith('{'); continue; }   // reactors, dictionaries
    if (inGroup || c >= 1000) continue;
    if (c === 101) { skipToZero(r); break; }   // "Embedded Object" repeats codes with other meanings
    switch (c) {
      case 8: e.layer = r.name() || '0'; break;
      case 6: e.lineType = r.name(); break;
      case 62: e.colorIndex = r.int(); break;
      case 420: e.color = r.int() & 0xffffff; break;
      case 60: e.isVisible = r.int() === 0; break;
      case 67: e.paper = r.int() === 1; break;
      case 210: case 220: case 230: setPoint(e, 'extrusionDirection', 210, r); break;
      default: handler(e, r);
    }
  }
  delete e.scan;
  return e;
}

/** Entities up to ENDBLK / ENDSEC; the reader is left on that pair. */
function readEntities(r, out) {
  let more = r.code === 0 || skipToZero(r);
  while (more && r.code === 0) {
    const type = r.word();
    if (type === 'ENDBLK' || type === 'ENDSEC' || type === 'EOF') return;
    const e = readEntity(r, type);
    if (e) {
      if (type === 'POLYLINE' || type === 'INSERT') {
        const part = type === 'POLYLINE' ? 'VERTEX' : 'ATTRIB';
        const list = type === 'POLYLINE' ? e.vertices : e.attribs;
        while (r.is(part)) list.push(readEntity(r, part));
        if (r.is('SEQEND')) skipToZero(r);
        if (type === 'POLYLINE') e.type = e.flag & 8 ? 'POLYLINE3D' : 'POLYLINE2D';
      }
      if (type !== 'VERTEX') out.push(e);
    }
    more = r.code === 0;
  }
}

function readHeader(r, model) {
  let name = '';
  while (r.next() && !r.is('ENDSEC')) {
    if (r.code === 9) name = r.word();
    else if (name === '$ACADVER') { model.version = r.ascii(); name = ''; }
    else if (name === '$DWGCODEPAGE') { model.codepage = r.ascii(); name = ''; }
    else if (name === '$INSUNITS') { model.insUnits = r.int(); name = ''; }
  }
  r.setEncoding(model.version, model.codepage);
}

function readTables(r, model, records) {
  let more = r.next();
  while (more && !r.is('ENDSEC')) {
    const type = r.code === 0 ? r.word() : '';
    if (type !== 'LAYER' && type !== 'BLOCK_RECORD') { more = r.next(); continue; }
    const row = { name: '', aci: 7, rgb: null, off: false, frozen: false, lineType: '', handle: '' };
    let inGroup = false;
    while ((more = r.next()) && r.code !== 0) {
      const c = r.code;
      if (c === 102) inGroup = r.text().trim().startsWith('{');
      if (inGroup || c === 102) continue;
      if (c === 2) row.name = r.name();
      else if (c === 5) row.handle = r.word();
      else if (c === 6) row.lineType = r.name();
      else if (c === 62) { const ci = r.int(); row.off = ci < 0; row.aci = Math.abs(ci); }
      else if (c === 420) row.rgb = r.int() & 0xffffff;
      else if (c === 70) row.frozen = Boolean(r.int() & 1);
    }
    if (type === 'LAYER') { if (row.name) model.layers.push(row); } else records.set(row.handle, row.name.toLowerCase());
  }
}

function readBlocks(r, model) {
  let more = r.next();
  while (more && !r.is('ENDSEC')) {
    if (!r.is('BLOCK')) { more = r.next(); continue; }
    const block = { name: '', handle: '', base: pt(), entities: [] };
    while ((more = r.next()) && r.code !== 0) {
      const c = r.code;
      if (c === 2) block.name = r.name();
      else if (c === 10) block.base.x = r.num();
      else if (c === 20) block.base.y = r.num();
    }
    if (more) readEntities(r, block.entities);
    addBlock(model, block);
    more = r.code >= 0;
    if (r.is('ENDBLK')) more = skipToZero(r);
  }
}

function readObjects(r, layouts) {
  let more = r.next();
  while (more && !r.is('ENDSEC')) {
    if (!r.is('LAYOUT')) { more = r.next(); continue; }
    const lo = { name: '', order: 0, record: '' };
    let own = false;   // plot settings come first and use the same codes
    while ((more = r.next()) && r.code !== 0) {
      const c = r.code;
      if (c === 100) own = r.word() === 'ACDBLAYOUT';
      else if (own && c === 1) lo.name = r.name();
      else if (own && c === 71) lo.order = r.int();
      else if (own && c === 330) lo.record = r.word();
    }
    layouts.push(lo);
  }
}

export function parseDxf(bytes) {
  const r = new DxfReader(bytes);
  const model = createModel('DXF');
  const records = new Map();
  const layouts = [];
  const entities = [];
  let sections = 0;
  while (r.next()) {
    if (!r.is('SECTION')) continue;
    if (!r.next() || r.code !== 2) continue;
    sections++;
    switch (r.word()) {
      case 'HEADER': readHeader(r, model); break;
      case 'TABLES': readTables(r, model, records); break;
      case 'BLOCKS': readBlocks(r, model); break;
      case 'ENTITIES': if (r.next()) readEntities(r, entities); break;
      case 'OBJECTS': readObjects(r, layouts); break;
      default: while (r.next() && !r.is('ENDSEC'));
    }
  }
  if (!sections) throw new Error('E_NOT_CAD');

  const activePaper = [];
  for (const e of entities) (e.paper ? activePaper : model.entities).push(e);

  // The active sheet's entities are in ENTITIES; every other sheet keeps them in its own block.
  const used = new Set();
  layouts.sort((a, b) => a.order - b.order);
  for (const lo of layouts) {
    const block = records.get(lo.record);
    if (!block || block === '*model_space' || used.has(block)) continue;
    used.add(block);
    const own = model.blocks.get(block)?.entities || [];
    model.papers.push({ name: lo.name || 'Layout', entities: block === '*paper_space' ? activePaper.concat(own) : own });
  }
  if (activePaper.length && !used.has('*paper_space')) model.papers.unshift({ name: 'Layout1', entities: activePaper });
  return model;
}
