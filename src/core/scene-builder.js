// FastPlanDWG: drawing model -> scene (layers, styles and packed layouts).
//
// Every limit below exists because a file can come from anywhere: blocks may nest or repeat until
// one small file asks for billions of lines. Past a limit the rest is left out and
// scene.meta.truncated tells the user so.
// SPDX-License-Identifier: GPL-3.0-or-later

import { aciToHex, rgbToHex } from './color.js';
import { unitFor } from './units.js';
import { cleanMText, cleanText, wrapText } from './text.js';
import { hatchLines, hatchRings } from './hatch.js';
import { LayoutBuilder, SNAP_END, SNAP_MID, SNAP_START } from './layout.js';
import {
  IDENTITY, TAU, applyX, applyY, bulgeArc, determinant, ellipsePoints, fitPointCurve,
  isSimilarity, multiply, ocsMatrix, scaleOf, splinePoints, sweepOf
} from './geometry.js';

export const LIMITS = {
  visits: 6e6, segments: 4e6, arcs: 1.5e6, texts: 4e5, fills: 2e5, fillPoints: 6e6,
  hatchSegments: 8000, styles: 65000, depth: 24
};

const SNAP_ALL = SNAP_START | SNAP_END | SNAP_MID;
const num = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const ROOT = Object.freeze({ layer: -1, color: -1, dash: -1 });

/** 0 continuous, 1 dashed, 2 dash-dot, 3 dotted */
function dashOf(lineType) {
  const u = String(lineType || '').toUpperCase();
  if (/CENTER|DASHDOT|PHANTOM|DIVIDE|BORDER/.test(u)) return 2;
  if (/DASH|HIDDEN/.test(u)) return 1;
  return /DOT/.test(u) ? 3 : 0;
}

class SceneBuilder {
  constructor(model) {
    this.model = model;
    this.isDwg = model.format === 'DWG';
    this.colors = [];
    this.colorIds = new Map();
    this.layers = [];
    this.layerIds = new Map();
    this.layerByHandle = new Map();
    this.styles = { layer: [], color: [], dash: [], width: [] };
    this.styleIds = new Map();
    this.visits = 0;
    this.truncated = false;
    this.out = null;
    this.stack = new Set();   // blocks being expanded, to stop a block that contains itself

    this.layer('0');
    for (const l of model.layers) this.defineLayer(l);
  }

  // ---- tables ----

  color(hex) {
    let id = this.colorIds.get(hex);
    if (id === undefined) {
      id = this.colors.length;
      this.colors.push(hex);
      this.colorIds.set(hex, id);
    }
    return id;
  }

  layer(name) {
    const known = this.layerIds.get(name);
    if (known !== undefined) return known;
    const clean = String(name ?? '').trim() || '0';
    const key = clean.toLowerCase();
    let id = this.layerIds.get(key);
    if (id === undefined) {
      id = this.layers.length;
      this.layers.push({ name: clean, hex: '#ffffff', color: this.color('#ffffff'), dash: 0, visible: true, count: 0 });
      this.layerIds.set(key, id);
    }
    this.layerIds.set(name, id);
    return id;
  }

  defineLayer(raw) {
    const id = this.layer(raw.name);
    const l = this.layers[id];
    l.hex = (raw.rgb != null && rgbToHex(raw.rgb)) || aciToHex(raw.aci);
    l.color = this.color(l.hex);
    l.dash = dashOf(raw.lineType);
    l.visible = !raw.off && !raw.frozen;
    if (raw.handle) this.layerByHandle.set(raw.handle, id);
  }

  style(ctx, width = 0) {
    const w = width > 0 ? Number(width.toPrecision(4)) : 0;
    const base = (ctx.layer * 65536 + ctx.color) * 4 + ctx.dash;
    const key = w ? `${base}|${w}` : base;
    let id = this.styleIds.get(key);
    if (id === undefined) {
      const s = this.styles;
      if (s.layer.length >= LIMITS.styles) {
        this.truncated = true;
        return this.styleIds.get(base) ?? 0;
      }
      id = s.layer.length;
      s.layer.push(ctx.layer);
      s.color.push(ctx.color);
      s.dash.push(ctx.dash);
      s.width.push(w);
      this.styleIds.set(key, id);
    }
    return id;
  }

  /** Layer, colour and line type of an entity inside `parent` (an INSERT, or ROOT). */
  context(ent, parent) {
    let layer = this.layer(ent.layer);
    if (layer === 0 && parent.layer >= 0) layer = parent.layer;   // layer 0 floats to the insert's
    const l = this.layers[layer];
    let color = l.color;
    const ci = Math.trunc(Number(ent.colorIndex));
    if (ent.color > 0 || (ent.color === 0 && !this.isDwg)) color = this.color(rgbToHex(ent.color));
    else if (ci > 0 && ci < 256) color = this.color(aciToHex(ci));
    else if (ci === 0 && ent.colorIndex != null) color = parent.color >= 0 ? parent.color : this.color('#ffffff');
    let dash = l.dash;
    if (ent.lineType) {
      const u = ent.lineType.toUpperCase();
      if (u === 'BYBLOCK') dash = Math.max(0, parent.dash);
      else if (u !== 'BYLAYER') dash = dashOf(u);
    }
    return { layer, color, dash };
  }

  // ---- output helpers (coordinates still local to `m`) ----

  room(kind, used, extra = 1) {
    if (used + extra <= LIMITS[kind]) return true;
    this.truncated = true;
    return false;
  }

  line(style, m, x1, y1, x2, y2, snap) {
    const o = this.out;
    if (!this.room('segments', o.segs.count)) return;
    o.segment(style, applyX(m, x1, y1), applyY(m, x1, y1), applyX(m, x2, y2), applyY(m, x2, y2), snap);
  }

  /** Flat points as one connected line. Curves only snap at their ends. */
  path(style, m, pts, { closed = false, curve = false } = {}) {
    const n = pts.length / 2;
    for (let i = 1; i < n; i++) {
      let snap = SNAP_ALL;
      if (curve) snap = (i === 1 ? SNAP_START : 0) | (i === n - 1 ? SNAP_END : 0);
      this.line(style, m, pts[i * 2 - 2], pts[i * 2 - 1], pts[i * 2], pts[i * 2 + 1], snap);
    }
    if (closed && n > 2 && (pts[0] !== pts[n * 2 - 2] || pts[1] !== pts[n * 2 - 1])) {
      this.line(style, m, pts[n * 2 - 2], pts[n * 2 - 1], pts[0], pts[1], curve ? 0 : SNAP_ALL);
    }
  }

  /** Counter-clockwise arc. Stays a true arc unless the block squeezes it into an ellipse. */
  arc(style, m, cx, cy, r, start, sweep) {
    if (!(r > 0)) return;
    if (!isSimilarity(m)) {
      this.path(style, m, ellipsePoints(cx, cy, r, 0, 0, r, start, sweep), { curve: true });
      return;
    }
    const o = this.out;
    if (!this.room('arcs', o.arcs.count)) return;
    const turn = Math.atan2(m[1], m[0]);
    const full = sweep > TAU - 1e-7;
    const from = determinant(m) > 0 ? turn + start : turn - start - sweep;   // mirrored: runs backwards
    o.arc(style, applyX(m, cx, cy), applyY(m, cx, cy), r * scaleOf(m), full ? 0 : from, full ? TAU : sweep, full ? 0 : SNAP_START | SNAP_END);
  }

  fill(style, m, alpha, rings) {
    const o = this.out;
    let points = 0;
    for (const r of rings) points += r.length / 2;
    if (!this.room('fills', o.fillStyle.len) || !this.room('fillPoints', o.fillPts.len / 2, points)) return;
    o.fill(style, alpha, rings.map((ring) => {
      const t = new Float64Array(ring.length);
      for (let i = 0; i < ring.length; i += 2) {
        t[i] = applyX(m, ring[i], ring[i + 1]);
        t[i + 1] = applyY(m, ring[i], ring[i + 1]);
      }
      return t;
    }));
  }

  /** h: 0 left, 1 centre, 2 right. v: 0 baseline, 1 bottom, 2 middle, 3 top. */
  label(style, m, string, x, y, height, rotation, h, v, { xScale = 1, flags = 0, fit = 0 } = {}) {
    if (!string || !(height > 0) || !this.room('texts', this.out.strings.length)) return;
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    const ux = m[0] * c + m[2] * s;
    const uy = m[1] * c + m[3] * s;
    const along = Math.hypot(ux, uy);
    const det = determinant(m);
    if (!(along > 0) || !det) return;
    const up = Math.abs(det) / along;   // how much the text's height is scaled
    let wide = ((xScale > 0 ? xScale : 1) * along) / up;
    let tall = det < 0 ? -1 : 1;
    if (flags & 2) wide = -wide;
    if (flags & 4) tall = -tall;
    this.out.text(style, string, h | (v << 2), [applyX(m, x, y), applyY(m, x, y), height * up, Math.atan2(uy, ux), wide, tall, fit * along]);
  }

  // ---- entities ----

  entity(ent, m, parent, depth) {
    if (!ent || !ent.type || ent.isVisible === false) return;
    if (++this.visits > LIMITS.visits) { this.truncated = true; return; }
    const draw = this[`draw${ent.type}`];
    if (!draw) return;
    const ctx = this.context(ent, parent);
    this.out.entityCount++;
    if (this.out.isModel) this.layers[ctx.layer].count++;
    this.out.breakRun();
    draw.call(this, ent, m, ctx, depth);
  }

  ocs(ent, m, elevation) {
    const o = ocsMatrix(ent.extrusionDirection, elevation);
    return o ? multiply(m, o) : m;
  }

  drawLINE(e, m, ctx) {
    const a = e.startPoint;
    const b = e.endPoint;
    if (a && b) this.line(this.style(ctx), m, num(a.x), num(a.y), num(b.x), num(b.y), SNAP_ALL);
  }

  drawPOINT(e, m, ctx) {
    const p = e.position;
    if (p && this.room('arcs', this.out.arcs.count)) {
      this.out.arc(this.style(ctx), applyX(m, num(p.x), num(p.y)), applyY(m, num(p.x), num(p.y)), 0, 0, TAU, 0);
    }
  }

  drawCIRCLE(e, m, ctx) {
    if (e.center) this.arc(this.style(ctx), this.ocs(e, m, e.elevation ?? e.center.z), num(e.center.x), num(e.center.y), num(e.radius), 0, TAU);
  }

  drawARC(e, m, ctx) {
    if (!e.center) return;
    const a = num(e.startAngle);
    this.arc(this.style(ctx), this.ocs(e, m, e.elevation ?? e.center.z), num(e.center.x), num(e.center.y), num(e.radius), a, sweepOf(a, num(e.endAngle, TAU)));
  }

  drawELLIPSE(e, m, ctx) {
    const c = e.center;
    const j = e.majorAxisEndPoint;
    if (!c || !j) return;
    // The minor axis is normal x major, so a downward normal turns it to the other side.
    const n = e.extrusionDirection;
    const nz = n && Number.isFinite(n.z) && (n.x || n.y || n.z) ? n.z / Math.hypot(num(n.x), num(n.y), n.z) : 1;
    const ratio = num(e.axisRatio, 1) * nz;
    const a = num(e.startAngle);
    const pts = ellipsePoints(num(c.x), num(c.y), num(j.x), num(j.y), -num(j.y) * ratio, num(j.x) * ratio, a, sweepOf(a, num(e.endAngle, TAU)));
    this.path(this.style(ctx), m, pts, { curve: true });
  }

  drawSPLINE(e, m, ctx) {
    const ctrl = e.controlPoints || [];
    const fit = e.fitPoints || [];
    const closed = Boolean(e.flag & 1);
    const pts = ctrl.length >= 2
      ? splinePoints(ctrl, e.degree, e.knots, e.weights)
      : fit.length >= 2 ? fitPointCurve(fit, closed) : [];
    if (pts.length >= 4) this.path(this.style(ctx), m, pts, { closed, curve: true });
  }

  drawLWPOLYLINE(e, m, ctx) {
    // LibreDWG hands over the DWG bit field, where bit 1 means "has a normal" and 512 "closed".
    this.polyline(e, e.vertices || [], this.ocs(e, m, e.elevation), ctx, Boolean(e.flag & (this.isDwg ? 512 : 1)));
  }

  drawPOLYLINE2D(e, m, ctx) {
    const flag = num(e.flag);
    const all = e.vertices || [];
    if (flag & 64) { this.polyface(all, m, ctx); return; }
    if (flag & 16) { this.polymesh(e, all, m, ctx); return; }
    this.polyline(e, all.filter((v) => !(v.flag & 16)), this.ocs(e, m, e.elevation), ctx, Boolean(flag & 1));
  }

  drawPOLYLINE3D(e, m, ctx) {
    this.polyline(e, (e.vertices || []).filter((v) => !(v.flag & 16)), m, ctx, Boolean(e.flag & 1));
  }

  polyline(e, vs, m, ctx, closed) {
    const n = vs.length;
    if (n < 2) return;
    const scale = scaleOf(m);
    const base = num(e.constantWidth) || num(e.startWidth);
    const baseEnd = num(e.constantWidth) || num(e.endWidth, base);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = vs[i];
      const b = vs[(i + 1) % n];
      const x1 = num(a.x);
      const y1 = num(a.y);
      const x2 = num(b.x);
      const y2 = num(b.y);
      let w1 = num(a.startWidth, base);
      let w2 = num(a.endWidth, baseEnd);
      if (!w1 && !w2 && e.constantWidth) { w1 = base; w2 = base; }
      const arc = bulgeArc(x1, y1, x2, y2, num(a.bulge));
      if (Math.abs(w1 - w2) > 1e-9 * Math.max(w1, w2) && !arc) {
        this.taper(this.style(ctx), m, x1, y1, x2, y2, w1 / 2, w2 / 2);   // arrow heads, valve symbols
        continue;
      }
      const style = this.style(ctx, ((w1 + w2) / 2) * scale);
      if (arc) this.arc(style, m, arc.cx, arc.cy, arc.r, arc.start, arc.sweep);
      else this.line(style, m, x1, y1, x2, y2, SNAP_ALL);
    }
  }

  taper(style, m, x1, y1, x2, y2, h1, h2) {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (!(len > 0)) return;
    const nx = -(y2 - y1) / len;
    const ny = (x2 - x1) / len;
    this.fill(style, m, 1, [[x1 + nx * h1, y1 + ny * h1, x2 + nx * h2, y2 + ny * h2, x2 - nx * h2, y2 - ny * h2, x1 - nx * h1, y1 - ny * h1]]);
  }

  polyface(vs, m, ctx) {
    const style = this.style(ctx);
    const points = vs.filter((v) => v.flag & 64);
    for (const f of vs) {
      if (!(f.flag & 128) || f.flag & 64) continue;
      const ids = [f.polyfaceIndex0, f.polyfaceIndex1, f.polyfaceIndex2, f.polyfaceIndex3].filter(Boolean);
      for (let i = 0; i < ids.length; i++) {
        const a = points[Math.abs(ids[i]) - 1];
        const b = points[Math.abs(ids[(i + 1) % ids.length]) - 1];
        if (ids[i] > 0 && a && b) this.line(style, m, a.x, a.y, b.x, b.y, SNAP_ALL);   // negative = hidden edge
      }
    }
  }

  polymesh(e, vs, m, ctx) {
    const style = this.style(ctx);
    const rows = Math.trunc(num(e.meshM));
    const cols = Math.trunc(num(e.meshN));
    if (rows < 2 || cols < 2 || rows * cols > vs.length) return;
    const join = (a, b) => this.line(style, m, a.x, a.y, b.x, b.y, SNAP_ALL);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = vs[r * cols + c];
        if (c + 1 < cols) join(v, vs[r * cols + c + 1]); else if (e.flag & 32) join(v, vs[r * cols]);
        if (r + 1 < rows) join(v, vs[(r + 1) * cols + c]); else if (e.flag & 1) join(v, vs[c]);
      }
    }
  }

  drawSOLID(e, m, ctx) {
    const c = [e.corner1, e.corner2, e.corner4, e.corner3].filter(Boolean);   // stored as a bow tie
    if (c.length >= 3) this.fill(this.style(ctx), this.ocs(e, m, e.corner1?.z), 0.92, [c.flatMap((p) => [num(p.x), num(p.y)])]);
  }

  drawTRACE(e, m, ctx) {
    this.drawSOLID(e, m, ctx);
  }

  draw3DFACE(e, m, ctx) {
    const c = [e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean);
    const style = this.style(ctx);
    for (let i = 0; i < c.length; i++) {
      const a = c[i];
      const b = c[(i + 1) % c.length];
      const same = a.x === b.x && a.y === b.y;
      if (!same && !(num(e.flag) & (1 << i))) this.line(style, m, num(a.x), num(a.y), num(b.x), num(b.y), SNAP_ALL);
    }
  }

  drawHATCH(e, m, ctx) {
    const rings = hatchRings(e.boundaryPaths);
    if (!rings.length) return;
    const w = this.ocs(e, m, e.elevation);
    const style = this.style({ ...ctx, dash: 0 });
    if (Number(e.solidFill) === 1 || e.gradientFlag) {
      this.fill(style, w, 0.42, rings);
      return;
    }
    const drawn = hatchLines(rings, e.definitionLines, LIMITS.hatchSegments, (x1, y1, x2, y2) => {
      this.out.breakRun();
      this.line(style, w, x1, y1, x2, y2, 0);
    });
    if (!drawn) this.fill(style, w, 0.16, rings);
  }

  drawLEADER(e, m, ctx) {
    const v = e.vertices || [];
    if (v.length < 2) return;
    const pts = e.isSpline ? fitPointCurve(v, false) : v.flatMap((p) => [num(p.x), num(p.y)]);
    this.path(this.style(ctx), m, pts, { curve: Boolean(e.isSpline) });
  }

  drawMULTILEADER(e, m, ctx) {
    const style = this.style(ctx);
    for (const section of e.leaderSections || []) {
      const end = section.lastLeaderLinePoint;
      for (const line of section.leaderLines || []) {
        const v = (line.vertices || []).concat(end ? [end] : []);
        if (v.length >= 2) this.path(style, m, v.flatMap((p) => [num(p.x), num(p.y)]));
        this.out.breakRun();
      }
      const d = section.doglegVector;
      const len = num(section.doglegLength);
      if (end && d && len) this.line(style, m, num(end.x), num(end.y), num(end.x) + num(d.x) * len, num(end.y) + num(d.y) * len, 0);
    }
    const at = e.textAnchor;
    const height = num(e.textHeight);
    if (at && e.textContent && height > 0) {
      const dir = e.textDirection;
      const rot = num(e.textRotation) || (dir && (dir.x || dir.y) ? Math.atan2(num(dir.y), num(dir.x)) : 0);
      const h = Math.max(0, Math.min(2, Math.trunc(num(e.textAttachmentPoint, 1)) - 1));
      this.label(style, m, wrapText(cleanMText(e.textContent), num(e.textWidth), height), num(at.x), num(at.y), height, rot, h, 3);
    }
  }

  drawMLINE(e, m, ctx) {
    const vs = e.vertices || [];
    const style = this.style(ctx);
    const count = Math.max(0, ...vs.map((v) => v.lines?.length || 0));
    const closed = Boolean(num(e.flags) & 2);
    for (let k = 0; k < Math.max(1, Math.min(count, 32)); k++) {
      const pts = [];
      for (const v of vs) {
        const off = num(v.lines?.[k]?.segmentParams?.[0]);
        pts.push(num(v.vertex?.x) + num(v.miterDirection?.x) * off, num(v.vertex?.y) + num(v.miterDirection?.y) * off);
      }
      this.out.breakRun();
      if (pts.length >= 4) this.path(style, m, pts, { closed });
    }
  }

  drawTEXT(e, m, ctx) {
    const start = e.startPoint;
    if (!start) return;
    const w = this.ocs(e, m, e.elevation);
    const string = cleanText(e.text);
    const height = num(e.textHeight) || 2.5;
    const end = e.endPoint;
    const hasEnd = end && Number.isFinite(end.x) && Number.isFinite(end.y);
    const ha = Math.trunc(num(e.halign));
    const va = Math.trunc(num(e.valign));
    const opts = { xScale: num(e.xScale, 1), flags: num(e.generationFlag) };
    if ((ha === 3 || ha === 5) && hasEnd) {   // aligned / fit: stretched between two points
      const dx = end.x - num(start.x);
      const dy = end.y - num(start.y);
      const fit = Math.hypot(dx, dy);
      if (fit > 0) {
        this.label(this.style(ctx), w, string, num(start.x), num(start.y), height, Math.atan2(dy, dx), 0, 0, { ...opts, fit });
        return;
      }
    }
    // Any other alignment hangs on the second point. The first is always the lower left corner,
    // which is what is left when a writer omits the second point or leaves it at 0,0.
    const unset = !hasEnd || (end.x === 0 && end.y === 0 && (num(start.x) !== 0 || num(start.y) !== 0));
    const aligned = (ha !== 0 || va !== 0) && !unset;
    const at = aligned ? end : start;
    const h = !aligned ? 0 : ha === 1 || ha === 4 ? 1 : ha === 2 ? 2 : 0;
    const v = !aligned ? 0 : ha === 4 ? 2 : va;
    this.label(this.style(ctx), w, string, num(at.x), num(at.y), height, num(e.rotation), h, v, opts);
  }

  drawATTRIB(e, m, ctx) {
    if (num(e.flags) & 1) return;   // invisible attribute
    // LibreDWG nests the text fields of ATTRIB / ATTDEF one level deeper.
    this.drawTEXT(e.text && typeof e.text === 'object' ? { ...e, ...e.text } : e, m, ctx);
  }

  drawATTDEF(e, m, ctx, depth) {
    if (depth > 0 && num(e.flags) & 2) this.drawATTRIB(e, m, ctx);   // only constant ones are shown
  }

  drawMTEXT(e, m, ctx) {
    const at = e.insertionPoint;
    if (!at) return;
    const d = e.direction;
    const rot = d && (d.x || d.y) ? Math.atan2(num(d.y), num(d.x)) : num(e.rotation);
    const a = Math.max(1, Math.min(9, Math.trunc(num(e.attachmentPoint, 1))));
    const height = num(e.textHeight) || 2.5;
    const string = wrapText(cleanMText(e.text), num(e.rectWidth), height);
    this.label(this.style(ctx), m, string, num(at.x), num(at.y), height, rot, (a - 1) % 3, a <= 3 ? 3 : a <= 6 ? 2 : 1);
  }

  /** Runs fn unless the block is missing, empty, nested too deep or inside itself. */
  inBlock(block, depth, fn) {
    if (!block?.entities.length || this.stack.has(block)) return;
    if (depth >= LIMITS.depth) { this.truncated = true; return; }
    this.stack.add(block);
    fn();
    this.stack.delete(block);
  }

  drawINSERT(e, m, ctx, depth) {
    const block = this.model.blocks.get(String(e.name || '').toLowerCase());
    this.inBlock(block, depth, () => {
      const at = e.insertionPoint || { x: 0, y: 0 };
      const rot = num(e.rotation);
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const sx = num(e.xScale, 1) || 1;
      const sy = num(e.yScale, 1) || 1;
      const bx = num(block.base.x);
      const by = num(block.base.y);
      const cols = Math.max(1, Math.trunc(num(e.columnCount, 1)));
      const rows = Math.max(1, Math.trunc(num(e.rowCount, 1)));
      const outer = this.ocs(e, m, e.elevation ?? at.z);
      for (let r = 0; r < rows; r++) {
        for (let k = 0; k < cols; k++) {
          const dx = k * num(e.columnSpacing);
          const dy = r * num(e.rowSpacing);
          // move(at) * rotate * move(grid) * scale * move(-base)
          const place = [c * sx, s * sx, -s * sy, c * sy, num(at.x) + c * dx - s * dy, num(at.y) + s * dx + c * dy];
          place[4] -= place[0] * bx + place[2] * by;
          place[5] -= place[1] * bx + place[3] * by;
          const inner = multiply(outer, place);
          for (const child of block.entities) this.entity(child, inner, ctx, depth + 1);
          if (this.visits > LIMITS.visits) return;
        }
      }
    });
    for (const a of e.attribs || []) this.entity(a, m, ctx, depth + 1);
  }

  drawDIMENSION(e, m, ctx, depth) {
    const block = this.model.blocks.get(String(e.name || '').toLowerCase());
    if (block?.entities.length) {
      this.inBlock(block, depth, () => { for (const child of block.entities) this.entity(child, m, ctx, depth + 1); });
      return;
    }
    const a = e.subDefinitionPoint1;
    const b = e.subDefinitionPoint2;
    if (a && b) this.line(this.style(ctx), m, num(a.x), num(a.y), num(b.x), num(b.y), 0);
    const value = Number.isFinite(e.measurement) ? e.measurement.toFixed(2) : '';
    const string = cleanMText(e.text ? String(e.text).replace('<>', value) : value);
    if (e.textPoint) this.label(this.style(ctx), this.ocs(e, m, 0), string, num(e.textPoint.x), num(e.textPoint.y), 2.5, num(e.textRotation), 1, 2);
  }

  drawACAD_TABLE(e, m, ctx, depth) {
    const block = this.model.byHandle.get(String(e.blockRecordHandle || '').toUpperCase())
      || this.model.blocks.get(String(e.name || '').toLowerCase());
    const at = e.startPoint;
    if (!at) return;
    this.inBlock(block, depth, () => {
      const d = e.directionVector;
      const rot = d && (d.x || d.y) ? Math.atan2(num(d.y), num(d.x)) : 0;
      const inner = multiply(m, [Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), num(at.x), num(at.y)]);
      for (const child of block.entities) this.entity(child, inner, ctx, depth + 1);
    });
  }

  drawVIEWPORT(e, m, ctx, depth) {
    if (this.out.isModel || depth > 0 || e === this.sheetView) return;
    // DXF: status 0 is off. DWG: LibreDWG leaves status at 0, the real switch is a flag bit.
    if (this.isDwg ? num(e.statusBitFlags) & 0x20000 : num(e.status, 1) === 0) return;
    const w = num(e.width);
    const h = num(e.height);
    const viewH = num(e.viewHeight);
    const c = e.viewportCenter;
    if (!c || !(w > 0) || !(h > 0)) return;
    const x0 = num(c.x) - w / 2;
    const y0 = num(c.y) - h / 2;
    const rect = [x0, y0, x0 + w, y0 + h];
    this.path(this.style(ctx), m, [x0, y0, x0 + w, y0, x0 + w, y0 + h, x0, y0 + h], { closed: true });
    const dir = e.viewDirection;
    const fromTop = !dir || !(dir.x || dir.y || dir.z) || dir.z / Math.hypot(num(dir.x), num(dir.y), num(dir.z)) > 0.99;
    if (!(viewH > 0) || !fromTop || !this.model.entities.length) return;
    const k = h / viewH;
    const tw = num(e.viewTwistAngle);
    const cos = Math.cos(tw) * k;
    const sin = Math.sin(tw) * k;
    const t = e.targetPoint || { x: 0, y: 0 };
    const d = e.displayCenter || { x: 0, y: 0 };
    // model -> paper: relative to the target, turned by the twist, then the display centre on `c`
    const matrix = [cos, sin, -sin, cos,
      num(c.x) - k * num(d.x) - (cos * num(t.x) - sin * num(t.y)),
      num(c.y) - k * num(d.y) - (sin * num(t.x) + cos * num(t.y))];
    const frozen = (e.frozenLayerIds || []).map((id) => this.layerByHandle.get(String(id).toUpperCase())).filter((id) => id !== undefined);
    this.out.viewports.push({ rect, matrix, frozen });
  }

  layout(name, entities, isModel) {
    this.out = new LayoutBuilder(name, isModel);
    // The first viewport of a sheet is the sheet itself, not a window into the model.
    const views = isModel ? [] : entities.filter((e) => e?.type === 'VIEWPORT');
    this.sheetView = (!this.isDwg && views.find((v) => v.viewportId === 1)) || (this.isDwg || !views.some((v) => v.viewportId) ? views[0] : null);
    for (const ent of entities) {
      this.entity(ent, IDENTITY, ROOT, 0);
      if (this.visits > LIMITS.visits) break;
    }
    return this.out;
  }

  build(fileName) {
    const { model } = this;
    const builders = [this.layout('Model', model.entities, true)];
    for (const p of model.papers) if (p.entities.length) builders.push(this.layout(p.name, p.entities, false));
    const count = this.styles.layer.length;
    const layouts = builders.map((b) => b.finish(count));
    const unit = unitFor(model.insUnits);
    const order = this.layers.map((_, i) => i).sort((a, b) => {
      if (a === 0 || b === 0) return a - b;
      const la = this.layers[a];
      const lb = this.layers[b];
      return lb.count - la.count || la.name.localeCompare(lb.name, undefined, { numeric: true });
    });
    return {
      meta: {
        fileName, format: model.format, version: model.version, insUnits: model.insUnits,
        unitLabel: unit.label, unitToMeters: unit.toMeters,
        blockCount: model.blocks.size, truncated: this.truncated
      },
      colors: this.colors,
      layers: this.layers.map((l) => ({ name: l.name, hex: l.hex, visible: l.visible, count: l.count })),
      layerOrder: order,
      styles: {
        count,
        layer: Uint16Array.from(this.styles.layer),
        color: Uint32Array.from(this.styles.color),
        dash: Uint8Array.from(this.styles.dash),
        width: Float64Array.from(this.styles.width)
      },
      layouts
    };
  }
}

export function buildScene(model, fileName) {
  return new SceneBuilder(model).build(fileName);
}

/** Buffers that can be handed to another thread without copying. */
export function sceneBuffers(scene) {
  const list = new Set();
  const visit = (v) => {
    if (ArrayBuffer.isView(v)) list.add(v.buffer);
    else if (v && typeof v === 'object' && !Array.isArray(v)) Object.values(v).forEach(visit);
  };
  visit(scene.styles);
  scene.layouts.forEach(visit);
  return [...list];
}
