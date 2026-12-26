// FastPlanDWG: draws a packed layout with any camera matrix onto a 2D context.
//
// paintLayout is a generator: it yields after every few thousand primitives, so the renderer can
// spread a huge drawing over several frames and drop it when the camera has moved on.
// SPDX-License-Identifier: GPL-3.0-or-later

import { TEXT_STRIDE } from '../core/layout.js';
import { invert, multiply } from '../core/geometry.js';

const STEP = 1500;          // primitives between two yields
const MERGE = 0.7;          // px: points closer than this to the last drawn one are skipped
const FAR = 6000;           // px: longer lines are cut to the canvas first
const FLAT_ARC = 3000;      // px radius from which arcs are drawn as line pieces
const LINE_WIDTH = 1.15;
const CAP_HEIGHT = 0.715;   // capital letter height / font size; CAD text height is the former
const DASHES = [[], [7, 4], [12, 3, 2, 3], [2, 3]];
const FONT = 'Roboto, "Segoe UI", "Noto Sans Devanagari", Arial, sans-serif';

/** World box seen through the matrix in a canvas of w x h px. */
export function visibleBox(matrix, x0, y0, x1, y1) {
  const inv = invert(matrix);
  if (!inv) return null;
  const xs = [];
  const ys = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    xs.push(inv[0] * x + inv[2] * y + inv[4]);
    ys.push(inv[1] * x + inv[3] * y + inv[5]);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Marks the pixels that already hold a dot, so a million specks cost one dot per pixel. */
export class DotMask {
  constructor(width, height) {
    this.w = Math.ceil(width);
    this.h = Math.ceil(height);
    this.cells = new Uint8Array(this.w * this.h);
  }

  clear() { this.cells.fill(0); }

  take(x, y) {
    if (!(x >= 0 && y >= 0 && x < this.w && y < this.h)) return false;
    const i = (y | 0) * this.w + (x | 0);
    if (this.cells[i]) return false;
    this.cells[i] = 1;
    return true;
  }
}

/**
 * env: { scene, visible: Uint8Array per layer, colors: css colour per scene colour, mask }
 * clip: [x0, y0, x1, y1] in px. `base` is the context's own transform (device pixel ratio).
 */
export function* paintLayout(ctx, layout, matrix, clip, env, base) {
  const box = visibleBox(matrix, ...clip);
  if (!box) return;
  const scale = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]));
  yield* paintFills(ctx, layout.fills, matrix, box, scale, env);
  for (const vp of layout.viewports) yield* paintViewport(ctx, vp, matrix, clip, env, base);
  yield* paintSegments(ctx, layout.segs, matrix, box, scale, clip, env);
  yield* paintArcs(ctx, layout.arcs, matrix, box, scale, env);
  yield* paintTexts(ctx, layout.texts, matrix, box, scale, env, base);
}

function* paintViewport(ctx, vp, matrix, clip, env, base) {
  const [x0, y0, x1, y1] = vp.rect;
  const px = [];
  const py = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    px.push(matrix[0] * x + matrix[2] * y + matrix[4]);
    py.push(matrix[1] * x + matrix[3] * y + matrix[5]);
  }
  const inner = [
    Math.max(clip[0], Math.min(...px)), Math.max(clip[1], Math.min(...py)),
    Math.min(clip[2], Math.max(...px)), Math.min(clip[3], Math.max(...py))
  ];
  if (inner[2] - inner[0] < 1 || inner[3] - inner[1] < 1) return;
  let visible = env.visible;
  if (vp.frozen.length) {
    visible = visible.slice();
    for (const id of vp.frozen) visible[id] = 0;
  }
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 4; i++) ctx.lineTo(px[i], py[i]);
  ctx.closePath();
  ctx.clip();
  try {
    yield* paintLayout(ctx, env.scene.layouts[0], multiply(matrix, vp.matrix), inner, { ...env, visible }, base);
  } finally {
    ctx.restore();   // also when the frame is abandoned half-way
  }
}

function setStroke(ctx, styles, s, scale, env) {
  const color = env.colors[styles.color[s]];
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  const wide = styles.width[s] * scale;
  ctx.lineWidth = Math.max(LINE_WIDTH, wide);
  ctx.lineCap = 'butt';
  ctx.lineJoin = wide > 2 ? 'round' : 'bevel';   // round joins on hairlines only cost time
  ctx.setLineDash(DASHES[styles.dash[s]]);
}

function dot(ctx, mask, x, y) {
  if (mask.take(x, y)) ctx.fillRect(x - 0.6, y - 0.6, 1.2, 1.2);
}

function* paintSegments(ctx, segs, m, box, scale, clip, env) {
  if (!segs.count) return;
  const { styles } = env.scene;
  const { data, styleChunks, chunkFirst, chunkBox } = segs;
  const { mask } = env;
  const [a, b, c, d, e, f] = m;
  const part = [0, 0, 0, 0];
  let work = 0;
  for (let s = 0; s < styles.count; s++) {
    const from = styleChunks[s];
    const to = styleChunks[s + 1];
    if (from === to || !env.visible[styles.layer[s]]) continue;
    setStroke(ctx, styles, s, scale, env);
    const margin = styles.width[s] / 2;
    const dashed = styles.dash[s] !== 0;
    const edge = 8 + margin * scale;
    const x0 = clip[0] - edge;
    const y0 = clip[1] - edge;
    const x1 = clip[2] + edge;
    const y1 = clip[3] + edge;
    const cut = [x0, y0, x1, y1];
    let pathSize = 0;
    // Connected segments become one path. (endX, endY): where the chain ends in the drawing;
    // (lastX, lastY): the last point put on the canvas; pending: the end is not drawn yet.
    let endX = NaN;
    let endY = NaN;
    let lastX = 0;
    let lastY = 0;
    let penX = 0;
    let penY = 0;
    let pending = false;
    let down = false;
    const finish = () => {
      if (!pending) return;
      if (down) ctx.lineTo(penX, penY); else dot(ctx, mask, lastX, lastY);
      pending = false;
    };
    ctx.beginPath();
    for (let k = from; k < to; k++) {
      const q = k * 4;
      if (chunkBox[q] - margin > box[2] || chunkBox[q + 2] + margin < box[0]
        || chunkBox[q + 1] - margin > box[3] || chunkBox[q + 3] + margin < box[1]) continue;
      const end = chunkFirst[k + 1] * 4;
      for (let i = chunkFirst[k] * 4; i < end; i += 4) {
        const wx = data[i];
        const wy = data[i + 1];
        const vx = data[i + 2];
        const vy = data[i + 3];
        const x2 = a * vx + c * vy + e;
        const y2 = b * vx + d * vy + f;
        if (wx !== endX || wy !== endY) {
          finish();
          lastX = a * wx + c * wy + e;
          lastY = b * wx + d * wy + f;
          down = false;
        }
        endX = vx;
        endY = vy;
        if (Math.abs(x2 - lastX) < MERGE && Math.abs(y2 - lastY) < MERGE) {
          penX = x2;
          penY = y2;
          pending = true;
          continue;
        }
        pending = false;
        if ((x2 < x0 && lastX < x0) || (x2 > x1 && lastX > x1) || (y2 < y0 && lastY < y0) || (y2 > y1 && lastY > y1)) {
          lastX = x2;
          lastY = y2;
          down = false;
          continue;
        }
        const far = Math.abs(x2 - lastX) + Math.abs(y2 - lastY) > (dashed ? 1500 : FAR)
          || Math.abs(lastX) > 32000 || Math.abs(lastY) > 32000;
        if (far) {
          if (clipLine(lastX, lastY, x2, y2, cut, part)) {
            ctx.moveTo(part[0], part[1]);
            ctx.lineTo(part[2], part[3]);
            pathSize++;
          }
          down = false;
        } else {
          if (!down) ctx.moveTo(lastX, lastY);
          ctx.lineTo(x2, y2);
          down = true;
          pathSize++;
        }
        lastX = x2;
        lastY = y2;
      }
      work += chunkFirst[k + 1] - chunkFirst[k];
      if (work >= STEP) {
        finish();
        if (pathSize) { ctx.stroke(); ctx.beginPath(); pathSize = 0; }
        down = false;
        work = 0;
        yield;
      }
    }
    finish();
    if (pathSize) ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** Liang-Barsky. Writes the visible part to `out`. */
export function clipLine(x1, y1, x2, y2, r, out) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    const p = i === 0 ? -dx : i === 1 ? dx : i === 2 ? -dy : dy;
    const q = i === 0 ? x1 - r[0] : i === 1 ? r[2] - x1 : i === 2 ? y1 - r[1] : r[3] - y1;
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  out[0] = x1 + t0 * dx;
  out[1] = y1 + t0 * dy;
  out[2] = x1 + t1 * dx;
  out[3] = y1 + t1 * dy;
  return true;
}

function* paintArcs(ctx, arcs, m, box, scale, env) {
  if (!arcs.count) return;
  const { styles } = env.scene;
  const { data, styleChunks, chunkFirst, chunkBox } = arcs;
  const turn = Math.atan2(m[1], m[0]);
  let work = 0;
  for (let s = 0; s < styles.count; s++) {
    const from = styleChunks[s];
    const to = styleChunks[s + 1];
    if (from === to || !env.visible[styles.layer[s]]) continue;
    setStroke(ctx, styles, s, scale, env);
    const margin = styles.width[s] / 2;
    let pathSize = 0;
    ctx.beginPath();
    for (let k = from; k < to; k++) {
      const q = k * 4;
      if (chunkBox[q] - margin > box[2] || chunkBox[q + 2] + margin < box[0]
        || chunkBox[q + 1] - margin > box[3] || chunkBox[q + 3] + margin < box[1]) continue;
      const end = chunkFirst[k + 1] * 5;
      for (let i = chunkFirst[k] * 5; i < end; i += 5) {
        const cx = data[i];
        const cy = data[i + 1];
        const r = data[i + 2];
        const reach = r + margin;
        if (cx - reach > box[2] || cx + reach < box[0] || cy - reach > box[3] || cy + reach < box[1]) continue;
        const x = m[0] * cx + m[2] * cy + m[4];
        const y = m[1] * cx + m[3] * cy + m[5];
        const pr = r * scale;
        if (r === 0) { ctx.fillRect(x - 1.1, y - 1.1, 2.2, 2.2); continue; }
        if (pr < MERGE) { dot(ctx, env.mask, x, y); continue; }
        const start = data[i + 3];
        const sweep = data[i + 4];
        if (pr > FLAT_ARC) pathSize += flatArc(ctx, m, cx, cy, r, start, sweep, pr, box);
        else {
          const at = turn - start;   // the canvas y axis points down, so angles run the other way
          ctx.moveTo(x + pr * Math.cos(at), y + pr * Math.sin(at));
          ctx.arc(x, y, pr, at, at - sweep, true);
          pathSize++;
        }
      }
      work += (chunkFirst[k + 1] - chunkFirst[k]) * 3;
      if (work >= STEP) {
        if (pathSize) { ctx.stroke(); ctx.beginPath(); pathSize = 0; }
        work = 0;
        yield;
      }
    }
    if (pathSize) ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** A huge arc: only the pieces near the view, each within a quarter pixel of the true curve. */
function flatArc(ctx, m, cx, cy, r, start, sweep, pr, box) {
  const pieces = Math.min(40000, Math.max(8, Math.ceil(sweep / (2 * Math.acos(1 - 0.25 / pr)))));
  const step = sweep / pieces;
  let px = cx + r * Math.cos(start);
  let py = cy + r * Math.sin(start);
  let down = false;
  let count = 0;
  for (let i = 1; i <= pieces; i++) {
    const t = start + step * i;
    const qx = cx + r * Math.cos(t);
    const qy = cy + r * Math.sin(t);
    const seen = Math.max(px, qx) >= box[0] && Math.min(px, qx) <= box[2] && Math.max(py, qy) >= box[1] && Math.min(py, qy) <= box[3];
    if (seen) {
      if (!down) ctx.moveTo(m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]);
      ctx.lineTo(m[0] * qx + m[2] * qy + m[4], m[1] * qx + m[3] * qy + m[5]);
      count++;
    }
    down = seen;
    px = qx;
    py = qy;
  }
  return count;
}

function* paintFills(ctx, fills, m, box, scale, env) {
  const { styles } = env.scene;
  let work = 0;
  for (let i = 0; i < fills.count; i++) {
    const s = fills.style[i];
    if (!env.visible[styles.layer[s]]) continue;
    const q = i * 4;
    const b = fills.box;
    if (b[q] > box[2] || b[q + 2] < box[0] || b[q + 1] > box[3] || b[q + 3] < box[1]) continue;
    ctx.fillStyle = env.colors[styles.color[s]];
    ctx.globalAlpha = fills.alpha[i];
    if (Math.max(b[q + 2] - b[q], b[q + 3] - b[q + 1]) * scale < 1) {
      const x = (b[q] + b[q + 2]) / 2;
      const y = (b[q + 1] + b[q + 3]) / 2;
      dot(ctx, env.mask, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
      work++;
    } else {
      ctx.beginPath();
      for (let r = fills.first[i]; r < fills.first[i + 1]; r++) {
        const end = fills.rings[r + 1] * 2;
        for (let p = fills.rings[r] * 2, first = true; p < end; p += 2, first = false) {
          const x = m[0] * fills.pts[p] + m[2] * fills.pts[p + 1] + m[4];
          const y = m[1] * fills.pts[p] + m[3] * fills.pts[p + 1] + m[5];
          if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        work += fills.rings[r + 1] - fills.rings[r];
      }
      ctx.fill('evenodd');   // islands inside a hatch stay empty
    }
    if (work >= STEP) { ctx.globalAlpha = 1; work = 0; yield; }
  }
  ctx.globalAlpha = 1;
}

function* paintTexts(ctx, texts, m, box, scale, env, base) {
  if (!texts.count) return;
  const { styles } = env.scene;
  const { data, style, align, strings } = texts;
  const turn = Math.atan2(m[1], m[0]);
  let font = 0;
  let work = 0;
  let painted = false;
  const restore = () => { if (painted) ctx.setTransform(...base); painted = false; };
  for (let i = 0; i < texts.count; i++) {
    const q = i * TEXT_STRIDE;
    const h = data[q + 2];
    const px = h * scale;
    if (px < 2.6 || !env.visible[styles.layer[style[i]]]) continue;
    const x = data[q];
    const y = data[q + 1];
    const string = strings[i];
    const reach = Math.max(h * (2 + string.length * Math.max(1, Math.abs(data[q + 4]))), data[q + 6]);
    if (x - reach > box[2] || x + reach < box[0] || y - reach > box[3] || y + reach < box[1]) continue;
    const size = px / CAP_HEIGHT;
    const whole = Math.max(6, Math.min(160, Math.round(size)));
    if (whole !== font) { ctx.font = `${whole}px ${FONT}`; font = whole; }
    ctx.fillStyle = env.colors[styles.color[style[i]]];
    const ha = align[i] & 3;
    const va = align[i] >> 2;
    ctx.textAlign = ha === 1 ? 'center' : ha === 2 ? 'right' : 'left';
    ctx.textBaseline = 'alphabetic';
    const lines = string.includes('\n') ? string.split('\n') : [string];
    const k = size / whole;
    let kx = k * data[q + 4];
    if (data[q + 6] > 0) {
      const natural = ctx.measureText(string).width;
      if (natural > 0) kx = (data[q + 6] * scale) / natural;
    }
    const ky = k * data[q + 5];
    const t = turn - data[q + 3];
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const sx = m[0] * x + m[2] * y + m[4];
    const sy = m[1] * x + m[3] * y + m[5];
    const r = multiply(base, [cos * kx, sin * kx, -sin * ky, cos * ky, sx, sy]);
    ctx.setTransform(r[0], r[1], r[2], r[3], r[4], r[5]);
    painted = true;
    const cap = whole * CAP_HEIGHT;
    const gap = (cap * 5) / 3;   // AutoCAD's single line spacing
    const drop = (lines.length - 1) * gap;
    const top = va === 3 ? cap : va === 2 ? (cap - drop) / 2 : -drop;
    for (let l = 0; l < lines.length; l++) if (lines[l]) ctx.fillText(lines[l], 0, top + l * gap);
    work += 60 + string.length;
    if (work >= STEP) { restore(); work = 0; yield; }
  }
  restore();
}
