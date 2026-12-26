// FastPlanDWG: collects one layout's primitives and packs them for fast drawing.
//
// Primitives are ordered by style (layer + colour + dash + width) and, inside a style, along a
// space-filling curve. Every group of up to CHUNK neighbours has a bounding box. A view is drawn
// by walking these boxes: no per-frame lists, no lookups of duplicates, nothing for the GC.
// SPDX-License-Identifier: GPL-3.0-or-later

import { Buf } from './geometry.js';

const CHUNK = 64;
export const SNAP_START = 1;
export const SNAP_END = 2;
export const SNAP_MID = 4;

const emptyBox = () => [Infinity, Infinity, -Infinity, -Infinity];

/** Spreads the low 10 bits so that two coordinates can be interleaved (Morton order). */
function spread(v) {
  let x = v & 1023;
  x = (x | (x << 8)) & 0x00ff00ff;
  x = (x | (x << 4)) & 0x0f0f0f0f;
  x = (x | (x << 2)) & 0x33333333;
  return (x | (x << 1)) & 0x55555555;
}

/** Runs of primitives that belong together (one entity in one style). */
class Runs {
  constructor() {
    this.style = new Buf(Uint16Array, 1024);
    this.first = new Buf(Uint32Array, 1024);
    this.box = new Buf(Float64Array, 4096);
  }

  get count() { return this.style.len; }

  open(style, first) {
    this.style.push1(style);
    this.first.push1(first);
    this.box.push(Infinity, Infinity, -Infinity, -Infinity);
  }

  grow(x0, y0, x1, y1) {
    const d = this.box.data;
    const i = this.box.len - 4;
    if (x0 < d[i]) d[i] = x0;
    if (y0 < d[i + 1]) d[i + 1] = y0;
    if (x1 > d[i + 2]) d[i + 2] = x1;
    if (y1 > d[i + 3]) d[i + 3] = y1;
  }

  /** Run numbers ordered by style, then by position. */
  order(view, styles) {
    const n = this.count;
    const box = this.box.data;
    const kx = 1023 / Math.max(1e-12, view[2] - view[0]);
    const ky = 1023 / Math.max(1e-12, view[3] - view[1]);
    const cell = (v) => Math.max(0, Math.min(1023, Math.floor(v)));
    const key = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const cx = (box[i * 4] + box[i * 4 + 2]) / 2;
      const cy = (box[i * 4 + 1] + box[i * 4 + 3]) / 2;
      key[i] = spread(cell((cx - view[0]) * kx)) | (spread(cell((cy - view[1]) * ky)) << 1);
    }
    let from = new Uint32Array(n);
    let to = new Uint32Array(n);
    for (let i = 0; i < n; i++) from[i] = i;
    const pass = (digit, size) => {   // one stable counting pass of a radix sort
      const at = new Uint32Array(size + 1);
      for (let i = 0; i < n; i++) at[digit(i) + 1]++;
      for (let i = 0; i < size; i++) at[i + 1] += at[i];
      for (let i = 0; i < n; i++) to[at[digit(from[i])]++] = from[i];
      [from, to] = [to, from];
    };
    pass((i) => key[i] & 1023, 1024);
    pass((i) => key[i] >>> 10, 1024);
    const st = this.style.data;
    pass((i) => st[i], Math.max(1, styles));
    return from;
  }
}

/** Primitives with `stride` numbers each, plus an optional flag byte. */
class Table {
  constructor(stride) {
    this.stride = stride;
    this.data = new Buf(Float64Array, stride * 1024);
    this.flags = new Buf(Uint8Array, 1024);
    this.runs = new Runs();
    this.openStyle = -1;
  }

  get count() { return this.flags.len; }

  /** The next primitive starts a new run even if its style is the same. */
  breakRun() { this.openStyle = -1; }

  add(style, flags, x0, y0, x1, y1) {
    if (this.openStyle !== style) {
      this.runs.open(style, this.count);
      this.openStyle = style;
    }
    this.flags.push1(flags);
    this.runs.grow(x0, y0, x1, y1);
  }

  pack(view, styles, boxOf) {
    const { stride, runs } = this;
    const total = this.count;
    const src = this.data.data;
    const srcFlags = this.flags.data;
    const data = new Float64Array(total * stride);
    const flags = new Uint8Array(total);
    const styleChunks = new Uint32Array(styles + 1);
    const chunkFirst = new Buf(Uint32Array, 256);
    const chunkBox = new Buf(Float64Array, 1024);
    let out = 0;
    let style = 0;
    let inChunk = 0;
    let box = null;
    const close = () => { if (box) chunkBox.push(...box); box = null; };
    for (const run of runs.order(view, styles)) {
      const s = runs.style.data[run];
      const first = runs.first.data[run];
      const end = run + 1 < runs.count ? runs.first.data[run + 1] : total;
      if (s !== style) {
        close();
        while (style < s) styleChunks[++style] = chunkFirst.len;
      }
      data.set(src.subarray(first * stride, end * stride), out * stride);
      for (let i = first; i < end; i++) {
        if (!box || inChunk === CHUNK) {
          close();
          chunkFirst.push1(out);
          box = emptyBox();
          inChunk = 0;
        }
        flags[out] = srcFlags[i];
        boxOf(data, out * stride, box);
        out++;
        inChunk++;
      }
    }
    close();
    while (style < styles) styleChunks[++style] = chunkFirst.len;
    chunkFirst.push1(total);
    return { count: total, data, flags, styleChunks, chunkFirst: chunkFirst.take(), chunkBox: chunkBox.take() };
  }
}

function segmentBox(d, i, b) {
  const x0 = Math.min(d[i], d[i + 2]);
  const x1 = Math.max(d[i], d[i + 2]);
  const y0 = Math.min(d[i + 1], d[i + 3]);
  const y1 = Math.max(d[i + 1], d[i + 3]);
  if (x0 < b[0]) b[0] = x0;
  if (y0 < b[1]) b[1] = y0;
  if (x1 > b[2]) b[2] = x1;
  if (y1 > b[3]) b[3] = y1;
}

function arcBox(d, i, b) {
  const r = d[i + 2];
  if (d[i] - r < b[0]) b[0] = d[i] - r;
  if (d[i + 1] - r < b[1]) b[1] = d[i + 1] - r;
  if (d[i] + r > b[2]) b[2] = d[i] + r;
  if (d[i + 1] + r > b[3]) b[3] = d[i + 1] + r;
}

export const TEXT_STRIDE = 7;   // x, y, height, rotation, width scale, height sign, fit width

export class LayoutBuilder {
  constructor(name, isModel) {
    this.name = name;
    this.isModel = isModel;
    this.segs = new Table(4);
    this.arcs = new Table(5);   // cx, cy, r, start, sweep; r = 0 is a point
    this.fillPts = new Buf(Float64Array, 1024);
    this.fillRings = new Buf(Uint32Array, 64);   // first point number of every ring
    this.fillFirst = new Buf(Uint32Array, 64);   // first ring number of every fill
    this.fillStyle = new Buf(Uint16Array, 64);
    this.fillAlpha = new Buf(Float32Array, 64);
    this.fillBox = new Buf(Float64Array, 256);
    this.textData = new Buf(Float64Array, 1024);
    this.textStyle = new Buf(Uint16Array, 128);
    this.textAlign = new Buf(Uint8Array, 128);
    this.strings = [];
    this.viewports = [];
    this.entityCount = 0;
  }

  breakRun() {
    this.segs.breakRun();
    this.arcs.breakRun();
  }

  segment(style, x1, y1, x2, y2, snap) {
    if (!Number.isFinite(x1 + y1 + x2 + y2)) return;
    this.segs.add(style, snap, Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2));
    this.segs.data.push(x1, y1, x2, y2);
  }

  arc(style, cx, cy, r, start, sweep, snap) {
    if (!Number.isFinite(cx + cy + r + start + sweep)) return;
    this.arcs.add(style, snap, cx - r, cy - r, cx + r, cy + r);
    this.arcs.data.push(cx, cy, r, start, sweep);
  }

  /** rings: arrays of flat [x, y, ...] already in layout coordinates. */
  fill(style, alpha, rings) {
    const box = emptyBox();
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (ring[i] < box[0]) box[0] = ring[i];
        if (ring[i] > box[2]) box[2] = ring[i];
        if (ring[i + 1] < box[1]) box[1] = ring[i + 1];
        if (ring[i + 1] > box[3]) box[3] = ring[i + 1];
      }
    }
    if (!box.every(Number.isFinite)) return;
    this.fillFirst.push1(this.fillRings.len);
    for (const ring of rings) {
      this.fillRings.push1(this.fillPts.len / 2);
      this.fillPts.reserve(ring.length);
      this.fillPts.data.set(ring, this.fillPts.len);
      this.fillPts.len += ring.length;
    }
    this.fillStyle.push1(style);
    this.fillAlpha.push1(alpha);
    this.fillBox.push(...box);
  }

  text(style, string, align, values) {
    if (!values.every(Number.isFinite)) return;
    this.strings.push(string);
    this.textStyle.push1(style);
    this.textAlign.push1(align);
    this.textData.push(...values);
  }

  /** Whole extents, and the part worth fitting on screen. */
  bounds() {
    const boxes = [];
    for (const t of [this.segs, this.arcs]) boxes.push([t.runs.box.data, t.runs.count * 4]);
    const frames = new Float64Array(this.viewports.flatMap((v) => v.rect));
    boxes.push([frames, frames.length]);
    const lines = unionOf(boxes);
    const soft = [[this.fillBox.data, this.fillBox.len]];
    const points = new Float64Array(this.strings.length * 4);
    for (let i = 0; i < this.strings.length; i++) {
      const x = this.textData.data[i * TEXT_STRIDE];
      const y = this.textData.data[i * TEXT_STRIDE + 1];
      points.set([x, y, x, y], i * 4);
    }
    soft.push([points, points.length]);
    let full = unionOf(boxes.concat(soft));
    if (!Number.isFinite(full[0])) return { full: [0, 0, 100, 100], view: [0, 0, 100, 100], empty: true };
    full = padded(full, 0);

    // A lone hatch or label far from every line must not shrink the drawing on "Fit".
    let use = boxes.concat(soft);
    if (lines[2] - lines[0] > 1e-9 && lines[3] - lines[1] > 1e-9) {
      const w = lines[2] - lines[0];
      const h = lines[3] - lines[1];
      if (full[2] - full[0] > w * 1.3 || full[3] - full[1] > h * 1.3) use = boxes;
    }
    return { full, view: padded(withoutStrays(use), 0.01), empty: false };
  }

  finish(styles) {
    const { full, view, empty } = this.bounds();
    this.fillFirst.push1(this.fillRings.len);
    this.fillRings.push1(this.fillPts.len / 2);
    return {
      name: this.name,
      isModel: this.isModel,
      empty,
      entityCount: this.entityCount,
      segs: this.segs.pack(view, styles, segmentBox),
      arcs: this.arcs.pack(view, styles, arcBox),
      fills: {
        count: this.fillStyle.len,
        pts: this.fillPts.take(),
        rings: this.fillRings.take(),
        first: this.fillFirst.take(),
        style: this.fillStyle.take(),
        alpha: this.fillAlpha.take(),
        box: this.fillBox.take()
      },
      texts: {
        count: this.strings.length,
        strings: this.strings,
        data: this.textData.take(),
        style: this.textStyle.take(),
        align: this.textAlign.take()
      },
      viewports: this.viewports,
      full,
      view
    };
  }
}

function unionOf(lists) {
  const u = emptyBox();
  for (const [d, len] of lists) {
    for (let i = 0; i < len; i += 4) {
      if (d[i] < u[0]) u[0] = d[i];
      if (d[i + 1] < u[1]) u[1] = d[i + 1];
      if (d[i + 2] > u[2]) u[2] = d[i + 2];
      if (d[i + 3] > u[3]) u[3] = d[i + 3];
    }
  }
  return u;
}

function padded(b, share) {
  const size = Math.max(b[2] - b[0], b[3] - b[1]);
  const min = size > 0 ? size * 1e-3 : 5;
  const px = Math.max(b[2] - b[0] > 0 ? 0 : min, (b[2] - b[0]) * share);
  const py = Math.max(b[3] - b[1] > 0 ? 0 : min, (b[3] - b[1]) * share);
  return [b[0] - px, b[1] - py, b[2] + px, b[3] + py];
}

/** Extents without the few objects that sit very far from the rest (typing slips, old remnants). */
function withoutStrays(lists) {
  const all = unionOf(lists);
  let total = 0;
  for (const [, len] of lists) total += len / 4;
  if (total < 20) return all;
  const step = Math.max(1, Math.floor(total / 20000));
  const xs = [];
  const ys = [];
  for (const [d, len] of lists) {
    for (let i = 0; i < len; i += 4 * step) { xs.push((d[i] + d[i + 2]) / 2); ys.push((d[i + 1] + d[i + 3]) / 2); }
  }
  const range = (v) => {
    v.sort((a, b) => a - b);
    const cut = Math.floor(v.length * 0.01);
    const lo = v[cut];
    const hi = v[v.length - 1 - cut];
    return [lo, hi, hi - lo];
  };
  const [x0, x1, w] = range(xs);
  const [y0, y1, h] = range(ys);
  const reach = 5 * Math.max(w, h);
  if (!(reach > 0)) return all;
  const kept = emptyBox();
  for (const [d, len] of lists) {
    for (let i = 0; i < len; i += 4) {
      const cx = (d[i] + d[i + 2]) / 2;
      const cy = (d[i + 1] + d[i + 3]) / 2;
      if (cx < x0 - reach || cx > x1 + reach || cy < y0 - reach || cy > y1 + reach) continue;
      if (d[i] < kept[0]) kept[0] = d[i];
      if (d[i + 1] < kept[1]) kept[1] = d[i + 1];
      if (d[i + 2] > kept[2]) kept[2] = d[i + 2];
      if (d[i + 3] > kept[3]) kept[3] = d[i + 3];
    }
  }
  return Number.isFinite(kept[0]) ? kept : all;
}
