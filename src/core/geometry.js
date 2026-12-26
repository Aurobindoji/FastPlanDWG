// FastPlanDWG: affine matrices, curves and growable typed buffers.
// SPDX-License-Identifier: GPL-3.0-or-later

export const TAU = Math.PI * 2;

// Matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f
export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

export function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5]
  ];
}

export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det || !Number.isFinite(det)) return null;
  return [
    m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det
  ];
}

export const applyX = (m, x, y) => m[0] * x + m[2] * y + m[4];
export const applyY = (m, x, y) => m[1] * x + m[3] * y + m[5];
export const determinant = (m) => m[0] * m[3] - m[1] * m[2];
export const scaleOf = (m) => Math.sqrt(Math.abs(determinant(m)));

/** True when circles stay circles: same scale on both axes and no shear. */
export function isSimilarity(m) {
  const xx = m[0] * m[0] + m[1] * m[1];
  const yy = m[2] * m[2] + m[3] * m[3];
  const max = Math.max(xx, yy);
  return max > 0 && Math.abs(xx - yy) <= max * 1e-3 && Math.abs(m[0] * m[2] + m[1] * m[3]) <= max * 1e-3;
}

/** Object coordinate system -> world (top view), from the DXF "arbitrary axis algorithm". */
export function ocsMatrix(normal, elevation) {
  if (!normal) return null;
  let nx = Number(normal.x) || 0;
  let ny = Number(normal.y) || 0;
  let nz = Number(normal.z) || 0;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12) return null;
  nx /= len; ny /= len; nz /= len;
  if (nz > 0.999999) return null;
  let ax;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) ax = [nz, 0, -nx];   // Y x N
  else ax = [-ny, nx, 0];                                                 // Z x N
  const al = Math.hypot(ax[0], ax[1], ax[2]);
  ax = ax.map((v) => v / al);
  const ayx = ny * ax[2] - nz * ax[1];
  const ayy = nz * ax[0] - nx * ax[2];
  const z = Number(elevation) || 0;
  return [ax[0], ax[1], ayx, ayy, nx * z, ny * z];
}

/** Counter-clockwise sweep from a to b, in (0, 2*PI]. */
export function sweepOf(a, b) {
  let s = (b - a) % TAU;
  if (s <= 1e-9) s += TAU;
  return s;
}

/** Arc of a polyline bulge, or null for a straight segment. start/sweep are counter-clockwise. */
export function bulgeArc(x1, y1, x2, y2, bulge) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (!(Math.abs(bulge) > 1e-6) || !Number.isFinite(bulge) || !(chord > 1e-12)) return null;
  // Signed distance from the chord's middle to the centre, along the chord's left normal.
  const k = (1 - bulge * bulge) / (4 * bulge);
  const cx = (x1 + x2) / 2 - dy * k;
  const cy = (y1 + y2) / 2 + dx * k;
  const r = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
  const sweep = 4 * Math.atan(Math.abs(bulge));
  const from = bulge > 0 ? Math.atan2(y1 - cy, x1 - cx) : Math.atan2(y2 - cy, x2 - cx);
  return { cx, cy, r, start: from, sweep, ccw: bulge > 0 };
}

/** Points of an elliptic arc as flat [x, y, ...]. (mx,my) major and (nx,ny) minor half axes. */
export function ellipsePoints(cx, cy, mx, my, nx, ny, start, sweep, out = []) {
  const steps = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 48)));
  for (let i = 0; i <= steps; i++) {
    const t = start + (sweep * i) / steps;
    const c = Math.cos(t);
    const s = Math.sin(t);
    out.push(cx + mx * c + nx * s, cy + my * c + ny * s);
  }
  return out;
}

const MAX_DEGREE = 11;
const MAX_SPLINE_POINTS = 6000;

/** B-spline / NURBS as flat [x, y, ...] (de Boor), sampled evenly inside every knot span. */
export function splinePoints(ctrl, degree, knots, weights) {
  const n = ctrl.length - 1;
  if (n < 1) return [];
  const p = Math.max(1, Math.min(Math.trunc(degree) || 3, n, MAX_DEGREE));
  let u = knots;
  let valid = Boolean(u) && u.length >= n + p + 2;
  for (let i = 1; valid && i < n + p + 2; i++) valid = u[i] >= u[i - 1];
  if (!valid || !(u[n + 1] > u[p])) {
    u = [];
    for (let i = 0; i <= n + p + 1; i++) u.push(i <= p ? 0 : i > n ? n - p + 1 : i - p);
  }
  const rational = Boolean(weights) && weights.length === ctrl.length;
  const spans = n - p + 1;
  const per = Math.max(2, Math.min(p === 1 ? 1 : 10, Math.floor(MAX_SPLINE_POINTS / spans)));
  const dx = new Float64Array(p + 1);
  const dy = new Float64Array(p + 1);
  const dw = new Float64Array(p + 1);
  const out = [];
  const at = (t, span) => {
    for (let j = 0; j <= p; j++) {
      const c = ctrl[span - p + j];
      const w = rational && weights[span - p + j] > 0 ? weights[span - p + j] : 1;
      dx[j] = (c.x || 0) * w;
      dy[j] = (c.y || 0) * w;
      dw[j] = w;
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = span - p + j;
        const den = u[i + p + 1 - r] - u[i];
        const a = den > 0 ? (t - u[i]) / den : 0;
        dx[j] = (1 - a) * dx[j - 1] + a * dx[j];
        dy[j] = (1 - a) * dy[j - 1] + a * dy[j];
        dw[j] = (1 - a) * dw[j - 1] + a * dw[j];
      }
    }
    const w = dw[p] || 1;
    out.push(dx[p] / w, dy[p] / w);
  };
  for (let span = p; span <= n; span++) {
    const a = u[span];
    const b = u[span + 1];
    if (!(b > a)) continue;
    if (!out.length) at(a, span);
    for (let i = 1; i <= per; i++) at(a + ((b - a) * i) / per, span);
  }
  return out;
}

/** Smooth curve through fit points (Catmull-Rom), for splines stored without control points. */
export function fitPointCurve(pts, closed) {
  const n = pts.length;
  const out = [pts[0].x || 0, pts[0].y || 0];
  if (n < 3) {
    for (let i = 1; i < n; i++) out.push(pts[i].x || 0, pts[i].y || 0);
    return out;
  }
  const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const last = closed ? n : n - 1;
  const per = Math.max(2, Math.min(8, Math.floor(MAX_SPLINE_POINTS / n)));
  for (let i = 0; i < last; i++) {
    const a = at(i - 1);
    const b = at(i);
    const c = at(i + 1);
    const d = at(i + 2);
    for (let s = 1; s <= per; s++) {
      const t = s / per;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3);
      out.push(f('x'), f('y'));
    }
  }
  return out;
}

/** Typed array that grows by doubling. */
export class Buf {
  constructor(Type, capacity = 256) {
    this.data = new Type(capacity);
    this.len = 0;
  }

  reserve(extra) {
    const need = this.len + extra;
    if (need <= this.data.length) return;
    let cap = this.data.length * 2;
    while (cap < need) cap *= 2;
    const next = new this.data.constructor(cap);
    next.set(this.data.subarray(0, this.len));
    this.data = next;
  }

  push(...values) {
    this.reserve(values.length);
    for (let i = 0; i < values.length; i++) this.data[this.len++] = values[i];
  }

  push1(v) {
    if (this.len === this.data.length) this.reserve(1);
    this.data[this.len++] = v;
  }

  take() {
    return this.data.slice(0, this.len);
  }
}
