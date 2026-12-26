// FastPlanDWG: $INSUNITS table and measurement helpers.
// SPDX-License-Identifier: GPL-3.0-or-later

const UNITS = {
  1: ['in', 0.0254],
  2: ['ft', 0.3048],
  3: ['mi', 1609.344],
  4: ['mm', 0.001],
  5: ['cm', 0.01],
  6: ['m', 1],
  7: ['km', 1000],
  8: ['µin', 2.54e-8],
  9: ['mil', 2.54e-5],
  10: ['yd', 0.9144],
  14: ['dm', 0.1],
  21: ['ft', 1200 / 3937]
};

const METERS = { m: 1, mm: 0.001, cm: 0.01, ft: 0.3048, in: 0.0254 };

/** { label, toMeters }. toMeters is 0 when the drawing does not say which unit it uses. */
export function unitFor(code) {
  const u = UNITS[Number(code)];
  return u ? { label: u[0], toMeters: u[1] } : { label: 'units', toMeters: 0 };
}

/**
 * Factor and label for showing drawing units in the unit the user picked. A drawing without units
 * has nothing to convert from, so there the pick only says what one drawing unit is.
 */
export function displayUnit(meta, choice) {
  const target = METERS[choice];
  if (!target) return { factor: 1, label: meta.unitLabel };
  if (!meta.unitToMeters) return { factor: 1, label: choice };
  return { factor: meta.unitToMeters / target, label: choice };
}

/** Length, last leg, area and closed perimeter of the picked points, in drawing units. */
export function measure(points) {
  const n = points.length;
  let length = 0;
  let last = 0;
  for (let i = 1; i < n; i++) {
    last = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    length += last;
  }
  if (n < 3) return { count: n, length, last, area: 0, perimeter: length };
  // Relative to the first point: survey coordinates are so large that x*y would lose digits.
  const { x: x0, y: y0 } = points[0];
  let twice = 0;
  for (let i = 1; i < n - 1; i++) {
    twice += (points[i].x - x0) * (points[i + 1].y - y0) - (points[i + 1].x - x0) * (points[i].y - y0);
  }
  const close = Math.hypot(points[n - 1].x - x0, points[n - 1].y - y0);
  return { count: n, length, last, area: Math.abs(twice) / 2, perimeter: length + close };
}

export function formatNumber(v) {
  if (!Number.isFinite(v)) return '0';
  const a = Math.abs(v);
  return v.toFixed(a >= 10000 ? 1 : a >= 100 ? 2 : 3);
}
