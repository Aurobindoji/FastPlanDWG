// FastPlanDWG: AutoCAD Color Index (ACI) palette and theme mapping.
// SPDX-License-Identifier: GPL-3.0-or-later

const PRIMARY = [
  '#ffffff', '#ff0000', '#ffff00', '#00ff00', '#00ffff',
  '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'
];
const GRAYS = ['#333333', '#545454', '#767676', '#989898', '#bababa', '#ffffff'];
const SHADES = [1, 0.8, 0.6, 0.5, 0.3];

function hex2(n) {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

function rgbHex(r, g, b) {
  return '#' + hex2(r) + hex2(g) + hex2(b);
}

// ACI 10..249 is a wheel of 24 hues, 15 degrees apart, with 5 shades x 2 saturations each.
function wheel(hue) {
  const h = (hue * 15) / 60;
  const x = 255 * (1 - Math.abs((h % 2) - 1));
  const t = Math.floor(x);
  switch (Math.floor(h)) {
    case 0: return [255, t, 0];
    case 1: return [t, 255, 0];
    case 2: return [0, 255, t];
    case 3: return [0, t, 255];
    case 4: return [t, 0, 255];
    default: return [255, 0, t];
  }
}

const ACI = PRIMARY.slice();
for (let i = 10; i < 250; i++) {
  const sub = (i - 10) % 10;
  const shade = SHADES[sub >> 1];
  let rgb = wheel(Math.floor((i - 10) / 10));
  if (sub & 1) rgb = rgb.map((v) => Math.round(v + (255 - v) * 0.5));
  ACI.push(rgbHex(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade));
}
ACI.push(...GRAYS);

export function aciToHex(index) {
  const i = Math.abs(Math.trunc(Number(index) || 0));
  return i > 0 && i < 256 ? ACI[i] : '#ffffff';
}

export function rgbToHex(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return rgbHex((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

/** Keeps a drawing readable on both the dark canvas and white paper. */
export function colorForTheme(hex, dark) {
  const n = parseInt(hex.slice(1), 16) || 0;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  if (dark) {
    if (lum < 0.14 && sat < 0.15) return '#e8eef5';
    if (r < 40 && g < 40 && b > 160) return '#5ca8ff';
    return hex;
  }
  if (lum > 0.88 && sat < 0.16) return '#111827';
  if (lum > 0.52) {
    const f = lum > 0.72 ? 0.54 : 0.64;
    return rgbHex(r * f, g * f, b * f);
  }
  return hex;
}
