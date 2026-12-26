// FastPlanDWG: hatch boundaries and pattern lines.
// SPDX-License-Identifier: GPL-3.0-or-later

import { TAU, bulgeArc, ellipsePoints, fitPointCurve, splinePoints, sweepOf } from './geometry.js';

const near = (ring, x, y) => {
  const n = ring.length;
  return n ? Math.hypot(ring[n - 2] - x, ring[n - 1] - y) : 0;
};

function appendBulge(ring, x1, y1, x2, y2, bulge) {
  const arc = bulgeArc(x1, y1, x2, y2, bulge);
  if (arc) {
    const pts = ellipsePoints(arc.cx, arc.cy, arc.r, 0, 0, arc.r, arc.ccw ? arc.start : arc.start + arc.sweep, arc.ccw ? arc.sweep : -arc.sweep);
    for (let i = 2; i < pts.length - 2; i++) ring.push(pts[i]);
  }
  ring.push(x2, y2);
}

/**
 * Circular / elliptic edge. Clockwise edges are stored with mirrored angles by AutoCAD but with
 * plain ones by some other programs, so the reading that joins the previous edge is used.
 */
function appendArcEdge(ring, edge) {
  const c = edge.center;
  let mx; let my; let nx; let ny;
  if (edge.type === 2) {
    if (!(edge.radius > 0)) return;
    mx = edge.radius; my = 0; nx = 0; ny = edge.radius;
  } else {
    if (!edge.end) return;
    const ratio = Number(edge.lengthOfMinorAxis) || 1;
    mx = edge.end.x || 0; my = edge.end.y || 0;
    nx = -my * ratio; ny = mx * ratio;
  }
  const a = edge.startAngle || 0;
  const b = edge.endAngle == null ? TAU : edge.endAngle;
  const make = (start, sweep) => ellipsePoints(c.x || 0, c.y || 0, mx, my, nx, ny, start, sweep);
  let pts;
  if (edge.isCCW === false || edge.isCCW === 0) {
    pts = make(-a, -sweepOf(a, b));
    const plain = make(a, -sweepOf(b, a));
    if (near(ring, plain[0], plain[1]) < near(ring, pts[0], pts[1]) * 0.5) pts = plain;
  } else pts = make(a, sweepOf(a, b));
  for (let i = 0; i < pts.length; i++) ring.push(pts[i]);
}

/** Boundary paths as rings of flat [x, y, ...] points. */
export function hatchRings(paths) {
  const rings = [];
  for (const path of paths || []) {
    const ring = [];
    const vs = path.vertices;
    if (vs && vs.length >= 2) {
      ring.push(vs[0].x || 0, vs[0].y || 0);
      for (let i = 0; i < vs.length; i++) {
        const a = vs[i];
        const b = vs[(i + 1) % vs.length];
        appendBulge(ring, a.x || 0, a.y || 0, b.x || 0, b.y || 0, Number(a.bulge) || 0);
      }
    } else {
      for (const edge of path.edges || []) {
        if (edge.type === 1 && edge.start && edge.end) {
          if (!ring.length) ring.push(edge.start.x || 0, edge.start.y || 0);
          ring.push(edge.end.x || 0, edge.end.y || 0);
        } else if ((edge.type === 2 || edge.type === 3) && edge.center) appendArcEdge(ring, edge);
        else if (edge.type === 4) {
          const ctrl = edge.controlPoints || [];
          const weights = ctrl.length && ctrl.every((p) => p.weight > 0) ? ctrl.map((p) => p.weight) : null;
          const pts = ctrl.length >= 2
            ? splinePoints(ctrl, edge.degree, edge.knots, weights)
            : edge.fitDatum?.length >= 2 ? fitPointCurve(edge.fitDatum, false) : [];
          for (let i = 0; i < pts.length; i++) ring.push(pts[i]);
        }
      }
    }
    if (ring.length >= 6 && ring.every(Number.isFinite)) rings.push(ring);
  }
  return rings;
}

const MAX_ROWS = 3000;

/**
 * Lines of a pattern hatch cut to the rings (even-odd). Calls emit(x1, y1, x2, y2) and returns
 * false when the pattern is too dense, or has no usable lines, and should be drawn as a tint.
 */
export function hatchLines(rings, lines, budget, emit) {
  const planned = [];
  let rows = 0;
  for (const line of lines || []) {
    const ux = Math.cos(line.angle || 0);
    const uy = Math.sin(line.angle || 0);
    const ox = line.offset?.x || 0;
    const oy = line.offset?.y || 0;
    const step = -ox * uy + oy * ux;   // distance between two rows
    if (!(Math.abs(step) > 1e-9)) continue;
    const bx = line.base?.x || 0;
    const by = line.base?.y || 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const v = ((ring[i + 1] - by) * ux - (ring[i] - bx) * uy) / step;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    const first = Math.ceil(lo);
    const count = Math.floor(hi) - first + 1;
    if (count <= 0) continue;
    rows += count;
    const dashes = (line.dashLengths || []).filter(Number.isFinite);
    planned.push({ ux, uy, bx, by, step, shift: ox * ux + oy * uy, first, count, dashes });
  }
  if (!planned.length || rows > MAX_ROWS) return false;

  const found = [];
  for (const p of planned) {
    const period = p.dashes.reduce((s, d) => s + Math.abs(d), 0);
    for (let k = 0; k < p.count; k++) {
      const row = p.first + k;
      const v = row * p.step;
      const cuts = [];
      for (const ring of rings) {
        let ax = ring[ring.length - 2] - p.bx;
        let ay = ring[ring.length - 1] - p.by;
        let av = ay * p.ux - ax * p.uy;
        for (let i = 0; i < ring.length; i += 2) {
          const cx = ring[i] - p.bx;
          const cy = ring[i + 1] - p.by;
          const cv = cy * p.ux - cx * p.uy;
          if ((av <= v) !== (cv <= v)) {
            const t = (v - av) / (cv - av);
            cuts.push((ax + t * (cx - ax)) * p.ux + (ay + t * (cy - ay)) * p.uy);
          }
          ax = cx; ay = cy; av = cv;
        }
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const from = cuts[i];
        const to = cuts[i + 1];
        if (!(to - from > 1e-12)) continue;
        const put = (s, e) => found.push(p.bx + s * p.ux - v * p.uy, p.by + s * p.uy + v * p.ux, p.bx + e * p.ux - v * p.uy, p.by + e * p.uy + v * p.ux);
        if (!(period > 1e-9)) put(from, to);
        else {
          if ((found.length / 4) + ((to - from) / period) * p.dashes.length > budget) return false;
          const origin = row * p.shift;
          const lead = origin + Math.floor((from - origin) / period) * period;
          const repeats = Math.min(budget, Math.ceil((to - lead) / period));
          for (let n = 0; n < repeats; n++) {
            let at = lead + n * period;
            for (const d of p.dashes) {
              const len = Math.abs(d);
              if (d >= 0) {
                const s = Math.max(from, at);
                const e = Math.min(to, at + len);
                if (e > s || (d === 0 && at >= from && at <= to)) put(s, e);
              }
              at += len;
            }
          }
        }
        if (found.length / 4 > budget) return false;
      }
    }
  }
  for (let i = 0; i < found.length; i += 4) emit(found[i], found[i + 1], found[i + 2], found[i + 3]);
  return true;
}
