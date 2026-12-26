// FastPlanDWG: camera, frame loop, snapping and overlays.
//
// The drawing is painted into an off-screen buffer a little larger than the screen, a few
// milliseconds per frame. Meanwhile the last finished buffer is shown moved, turned and scaled to
// the current camera. So a finger always gets an answer within one frame, however big the drawing
// is, and small drawings are simply finished (and sharp) in every frame.
// SPDX-License-Identifier: GPL-3.0-or-later

import { colorForTheme } from '../core/color.js';
import { SNAP_END, SNAP_MID, SNAP_START, TEXT_STRIDE } from '../core/layout.js';
import { displayUnit, formatNumber, measure } from '../core/units.js';
import { applyX, applyY, invert } from '../core/geometry.js';
import { DotMask, paintLayout } from './painter.js';

const DARK = '#101419';
const LIGHT = '#f8fafc';
const MARGIN = 72;          // css px painted around the screen, so a drag has something to reveal
const IDLE_BUDGET = 11;     // ms of painting per frame while the camera rests
const MOVE_BUDGET = 5;      // ... and while a finger is moving it
const LIVE_COST = 7;        // ms: drawings painted faster than this stay sharp while moving
const SLOW_FRAME = 21;      // ms between frames: the GPU is behind, so paint less per frame
const MAX_STEPS = 400;
const UI_FONT = 'Roboto, "Segoe UI", "Noto Sans Devanagari", sans-serif';

const sameCamera = (a, b) => a.x === b.x && a.y === b.y && a.zoom === b.zoom && a.angle === b.angle;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.scene = null;
    this.layout = null;
    this.layoutIndex = 0;
    this.dark = true;
    this.camera = { x: 0, y: 0, zoom: 1, angle: 0 };
    this.fitZoom = 1;
    this.visible = new Uint8Array(0);
    this.colors = [];
    this.moving = false;
    this.version = 0;       // changes whenever the picture itself (not the camera) changes
    this.front = null;      // finished: { canvas, camera, version, layout }
    this.spare = null;
    this.job = null;
    this.cost = 0;
    this.steps = 24;        // paint steps allowed per frame; follows how fast frames really come
    this.lastFrame = 0;
    this.frame = 0;
    this.measure = { active: false, mode: 'dist', snap: true, unit: 'auto', points: [], hover: null };
    this.mark = null;       // search hit: { x, y, text, since }
    this.onFrame = null;
  }

  // ---- scene ----

  resize(width, height) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.dpr = Math.min(globalThis.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.marginPx = Math.round(MARGIN * this.dpr);
    this.margin = this.marginPx / this.dpr;
    this.mask = new DotMask(this.width + 2 * this.margin, this.height + 2 * this.margin);
    this.dropBuffers();
    this.draw();
  }

  dropBuffers() {
    this.abandonJob();
    this.front = null;
    this.spare = null;
  }

  setScene(scene) {
    this.dropBuffers();
    this.scene = scene;
    this.layout = null;
    this.mark = null;
    this.measure.points = [];
    this.measure.hover = null;
    this.camera.angle = 0;
    if (scene) {
      this.visible = Uint8Array.from(scene.layers, (l) => (l.visible ? 1 : 0));
      this.recolor();
      this.setLayout(0);
    } else this.draw();
  }

  setLayout(index) {
    const layout = this.scene?.layouts[index];
    if (!layout) return;
    this.layoutIndex = index;
    this.layout = layout;
    this.mark = null;
    this.measure.points = [];
    this.measure.hover = null;
    this.cost = 0;
    this.dropBuffers();
    this.touch();
    this.fit();
  }

  touch() {
    this.version++;
    this.draw();
  }

  recolor() {
    if (this.scene) this.colors = this.scene.colors.map((c) => colorForTheme(c, this.dark));
  }

  setTheme(dark) {
    this.dark = dark;
    this.recolor();
    this.touch();
  }

  setLayerVisible(id, on) {
    this.visible[id] = on ? 1 : 0;
    this.touch();
  }

  setAllLayersVisible(on) {
    this.visible.fill(on ? 1 : 0);
    this.touch();
  }

  // ---- camera ----

  /** World -> screen px, as a matrix; `pad` shifts it into the larger buffer. */
  matrix(cam = this.camera, pad = 0) {
    const c = Math.cos(cam.angle) * cam.zoom;
    const s = Math.sin(cam.angle) * cam.zoom;
    return [c, s, s, -c, this.width / 2 + pad - c * cam.x - s * cam.y, this.height / 2 + pad - s * cam.x + c * cam.y];
  }

  toScreen(x, y) {
    const m = this.matrix();
    return { x: applyX(m, x, y), y: applyY(m, x, y) };
  }

  toWorld(sx, sy) {
    const { x, y, zoom, angle } = this.camera;
    const px = (sx - this.width / 2) / zoom;
    const py = (sy - this.height / 2) / zoom;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return { x: x + px * c + py * s, y: y + px * s - py * c };
  }

  clampZoom(z) {
    return Math.max(this.fitZoom * 0.12, Math.min(this.fitZoom * 20000, z));
  }

  /** Puts world point (wx, wy) under screen point (sx, sy). */
  pin(wx, wy, sx, sy, zoom = this.camera.zoom, angle = this.camera.angle) {
    const cam = this.camera;
    cam.zoom = this.clampZoom(zoom);
    cam.angle = angle;
    const px = (sx - this.width / 2) / cam.zoom;
    const py = (sy - this.height / 2) / cam.zoom;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    cam.x = wx - px * c - py * s;
    cam.y = wy - px * s + py * c;
    this.draw();
  }

  zoomAt(factor, sx, sy) {
    const w = this.toWorld(sx, sy);
    this.pin(w.x, w.y, sx, sy, this.camera.zoom * factor);
  }

  fit() {
    if (!this.layout) return;
    const [x0, y0, x1, y1] = this.layout.view;
    const w = Math.max(1e-9, x1 - x0);
    const h = Math.max(1e-9, y1 - y0);
    const c = Math.abs(Math.cos(this.camera.angle));
    const s = Math.abs(Math.sin(this.camera.angle));
    const roomW = Math.max(40, this.width - 28);
    const roomH = Math.max(40, this.height - 150);   // top bar and tool dock
    this.camera.x = (x0 + x1) / 2;
    this.camera.y = (y0 + y1) / 2;
    this.camera.zoom = this.fitZoom = Math.min(roomW / (w * c + h * s), roomH / (w * s + h * c));
    this.draw();
  }

  focus(x, y, span) {
    this.camera.x = x;
    this.camera.y = y;
    if (span > 0) this.camera.zoom = this.clampZoom(Math.max(this.camera.zoom, (Math.min(this.width, this.height) * 0.42) / span));
    this.draw();
  }

  get degrees() {
    const d = Math.round((this.camera.angle * 180) / Math.PI) % 360;
    return d < 0 ? d + 360 : d;
  }

  setDegrees(deg) {
    this.camera.angle = ((((Number(deg) || 0) % 360) + 360) % 360) * (Math.PI / 180);
    this.draw();
  }

  setMoving(on) {
    if (this.moving === on) return;
    this.moving = on;
    if (!on) this.draw();
  }

  // ---- frame loop ----

  draw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      this.render(now);
    });
  }

  abandonJob() {
    if (!this.job) return;
    this.job.steps.return();
    this.cost = Math.max(this.cost, this.job.spent);   // known to be at least this slow
    this.job = null;
  }

  startJob() {
    this.abandonJob();
    const w = this.canvas.width + 2 * this.marginPx;
    const h = this.canvas.height + 2 * this.marginPx;
    const canvas = this.spare || document.createElement('canvas');
    this.spare = null;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d', { alpha: false });
    const base = [this.dpr, 0, 0, this.dpr, 0, 0];
    ctx.setTransform(...base);
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.dark ? DARK : LIGHT;
    ctx.fillRect(0, 0, w / this.dpr, h / this.dpr);
    this.mask.clear();
    const camera = { ...this.camera };
    const env = { scene: this.scene, visible: this.visible.slice(), colors: this.colors, mask: this.mask };
    const steps = paintLayout(ctx, this.layout, this.matrix(camera, this.margin), [0, 0, w / this.dpr, h / this.dpr], env, base);
    this.job = { canvas, camera, version: this.version, layout: this.layout, steps, spent: 0 };
  }

  /** Whether the finished buffer still serves while the camera moves. */
  covers(front) {
    const cam = this.camera;
    const ratio = cam.zoom / front.camera.zoom;
    if (ratio > 1.7 || ratio < 0.8) return false;
    const at = this.toScreen(front.camera.x, front.camera.y);
    const slack = this.margin * ratio;
    if (Math.abs(at.x - this.width / 2) > slack || Math.abs(at.y - this.height / 2) > slack) return false;
    return Math.abs(cam.angle - front.camera.angle) < 0.03;
  }

  render(now) {
    const { ctx } = this;
    if (!this.layout) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = this.dark ? DARK : LIGHT;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    // The clock only sees the recording of draw calls; painting them happens later, elsewhere. The
    // gap between frames shows the true cost.
    const gap = now - this.lastFrame;
    this.lastFrame = now;
    if (gap < 200 && this.job) this.steps = gap > SLOW_FRAME ? Math.max(1, this.steps * 0.6) : Math.min(MAX_STEPS, this.steps * 1.15 + 1);
    const fresh = (b) => b && b.version === this.version && sameCamera(b.camera, this.camera);
    let again = false;
    if (!fresh(this.front)) {
      const stale = !this.front || this.front.version !== this.version;
      const live = this.cost < LIVE_COST;
      const wanted = !this.moving || stale || live || !this.covers(this.front);
      if (this.job && (this.job.version !== this.version || ((!this.moving || live) && !fresh(this.job)))) this.abandonJob();
      if (!this.job && wanted) this.startJob();
      if (this.job) this.work(this.moving ? MOVE_BUDGET : IDLE_BUDGET);
      again = Boolean(this.job) || (!this.moving && !fresh(this.front));
    }
    // Before the first buffer of a layout is finished, show it while it grows.
    const shown = this.front || this.job;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (fresh(shown)) ctx.drawImage(shown.canvas, -this.marginPx, -this.marginPx);
    else {
      ctx.fillStyle = this.dark ? DARK : LIGHT;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      if (shown) {
        const at = this.toScreen(shown.camera.x, shown.camera.y);
        const k = this.camera.zoom / shown.camera.zoom;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, at.x * this.dpr, at.y * this.dpr);
        ctx.rotate(this.camera.angle - shown.camera.angle);
        ctx.scale(k, k);
        const w = shown.canvas.width / this.dpr;
        const h = shown.canvas.height / this.dpr;
        ctx.drawImage(shown.canvas, -w / 2, -h / 2, w, h);
      }
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.mark) again = this.paintMark(now) || again;
    if (this.measure.active) this.paintMeasure();
    this.onFrame?.();
    if (again) this.draw();
  }

  work(budget) {
    const { job } = this;
    const started = performance.now();
    let left = Math.ceil(this.moving ? this.steps / 2 : this.steps);
    let done = false;
    do done = job.steps.next().done; while (!done && --left > 0 && performance.now() - started < budget);
    job.spent += performance.now() - started;
    if (!done) return;
    this.cost = job.spent;
    this.job = null;
    this.spare = this.front && this.front.canvas !== job.canvas ? this.front.canvas : null;
    this.front = { canvas: job.canvas, camera: job.camera, version: job.version, layout: job.layout };
  }

  // ---- picking and search ----

  /** Nearest end, middle or centre point within `radius` px, in layout coordinates, or null. */
  snapAt(sx, sy, radius) {
    if (!this.layout) return null;
    const w = this.toWorld(sx, sy);
    const reach = radius / this.camera.zoom;
    let best = this.nearest(this.layout, w.x, w.y, reach, this.visible);
    for (const vp of this.layout.viewports) {
      if (w.x < vp.rect[0] || w.x > vp.rect[2] || w.y < vp.rect[1] || w.y > vp.rect[3]) continue;
      const inv = invert(vp.matrix);
      if (!inv) continue;
      const k = Math.hypot(vp.matrix[0], vp.matrix[1]);
      const hit = this.nearest(this.scene.layouts[0], applyX(inv, w.x, w.y), applyY(inv, w.x, w.y), reach / k, this.visible);
      if (hit && (!best || hit.d * k * k < best.d)) {
        best = { x: applyX(vp.matrix, hit.x, hit.y), y: applyY(vp.matrix, hit.x, hit.y), kind: hit.kind, d: hit.d * k * k };
      }
    }
    return best && { x: best.x, y: best.y, kind: best.kind };
  }

  nearest(layout, x, y, reach, visible) {
    const { styles } = this.scene;
    let best = null;
    let limit = reach * reach;
    const offer = (px, py, kind) => {
      const d = (px - x) ** 2 + (py - y) ** 2;
      const rank = kind === 'end' ? d * 0.7 : d;   // ends win over middles that are about as near
      if (d <= reach * reach && rank < limit) { limit = rank; best = { x: px, y: py, kind, d: rank }; }
    };
    const scan = (table, visit, grow) => {
      const { styleChunks, chunkFirst, chunkBox } = table;
      for (let s = 0; s < styles.count; s++) {
        if (!visible[styles.layer[s]]) continue;
        for (let k = styleChunks[s]; k < styleChunks[s + 1]; k++) {
          const q = k * 4;
          if (chunkBox[q] > x + reach || chunkBox[q + 2] < x - reach || chunkBox[q + 1] > y + reach || chunkBox[q + 3] < y - reach) continue;
          for (let i = chunkFirst[k]; i < chunkFirst[k + 1]; i++) visit(table.data, i * grow, table.flags[i]);
        }
      }
    };
    scan(layout.segs, (d, i, f) => {
      if (f & SNAP_START) offer(d[i], d[i + 1], 'end');
      if (f & SNAP_END) offer(d[i + 2], d[i + 3], 'end');
      if (f & SNAP_MID) offer((d[i] + d[i + 2]) / 2, (d[i + 1] + d[i + 3]) / 2, 'mid');
    }, 4);
    scan(layout.arcs, (d, i, f) => {
      const r = d[i + 2];
      offer(d[i], d[i + 1], r ? 'center' : 'end');
      if (f & SNAP_START) offer(d[i] + r * Math.cos(d[i + 3]), d[i + 1] + r * Math.sin(d[i + 3]), 'end');
      if (f & SNAP_END) offer(d[i] + r * Math.cos(d[i + 3] + d[i + 4]), d[i + 1] + r * Math.sin(d[i + 3] + d[i + 4]), 'end');
    }, 5);
    return best;
  }

  /** Visible texts containing the query, also those seen through a sheet's viewports. */
  search(query) {
    const q = query.trim().toLocaleLowerCase();
    if (!q || !this.layout) return [];
    const hits = [];
    const collect = (layout, matrix, rect, k) => {
      const { count, strings, data, style } = layout.texts;
      for (let i = 0; i < count; i++) {
        if (!this.visible[this.scene.styles.layer[style[i]]] || !strings[i].toLocaleLowerCase().includes(q)) continue;
        const at = i * TEXT_STRIDE;
        const x = matrix ? applyX(matrix, data[at], data[at + 1]) : data[at];
        const y = matrix ? applyY(matrix, data[at], data[at + 1]) : data[at + 1];
        if (rect && (x < rect[0] || x > rect[2] || y < rect[1] || y > rect[3])) continue;
        hits.push({ x, y, h: data[at + 2] * k, text: strings[i].replace(/\s+/g, ' ') });
      }
    };
    collect(this.layout, null, null, 1);
    for (const vp of this.layout.viewports) collect(this.scene.layouts[0], vp.matrix, vp.rect, Math.hypot(vp.matrix[0], vp.matrix[1]));
    return hits;
  }

  showHit(hit) {
    this.mark = hit && { ...hit, since: performance.now() };
    if (hit) this.focus(hit.x, hit.y, Math.max(hit.h * 14, (this.layout.view[2] - this.layout.view[0]) * 0.04));
    else this.draw();
  }

  // ---- overlays ----

  measured() {
    const unit = displayUnit(this.scene ? this.scene.meta : { unitLabel: '' }, this.measure.unit);
    const m = measure(this.measure.points);
    const f = unit.factor;
    return { count: m.count, length: m.length * f, last: m.last * f, area: m.area * f * f, perimeter: m.perimeter * f, unit: unit.label, factor: f };
  }

  pill(text, x, y, border, ink) {
    const { ctx } = this;
    ctx.font = `600 12px ${UI_FONT}`;
    const w = ctx.measureText(text).width + 14;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - w / 2, y - 11, w, 22, 6); else ctx.rect(x - w / 2, y - 11, w, 22);
    ctx.fillStyle = 'rgba(15,23,42,.92)';
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.3;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
  }

  paintMark(now) {
    const { ctx, mark } = this;
    const p = this.toScreen(mark.x, mark.y);
    const age = Math.max(0, now - mark.since) / 1000;
    const alive = age < 4.5;
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.3;
    if (alive) {
      const wave = (age * 1.4) % 1;
      ctx.globalAlpha = (1 - wave) * 0.9;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14 + wave * 34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(251,191,36,.22)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    this.pill(mark.text.length > 28 ? `${mark.text.slice(0, 27)}…` : mark.text, p.x, p.y - 28, '#fbbf24', '#fef3c7');
    return alive;
  }

  paintMeasure() {
    const { ctx } = this;
    const { points, mode, hover } = this.measure;
    const at = points.map((p) => this.toScreen(p.x, p.y));
    const n = at.length;
    const ring = mode === 'area' && n >= 3;
    if (n >= 2) {
      ctx.beginPath();
      at.forEach((p) => ctx.lineTo(p.x, p.y));
      if (ring) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(56,189,248,.16)';
        ctx.fill();
      }
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      const { factor, unit } = this.measured();
      for (let i = 0; i < (ring ? n : n - 1); i++) {
        const j = (i + 1) % n;
        if (Math.hypot(at[j].x - at[i].x, at[j].y - at[i].y) < 44) continue;
        const d = Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y) * factor;
        this.pill(`${formatNumber(d)} ${unit}`, (at[i].x + at[j].x) / 2, (at[i].y + at[j].y) / 2, '#38bdf8', '#e0f2fe');
      }
    }
    at.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = points[i].kind ? '#22c55e' : '#38bdf8';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.8;
      ctx.fill();
      ctx.stroke();
    });
    if (hover) {
      const p = this.toScreen(hover.x, hover.y);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (hover.kind === 'end') ctx.rect(p.x - 7, p.y - 7, 14, 14);
      else if (hover.kind === 'mid') { ctx.moveTo(p.x, p.y - 8); ctx.lineTo(p.x + 8, p.y + 6); ctx.lineTo(p.x - 8, p.y + 6); ctx.closePath(); } else ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
