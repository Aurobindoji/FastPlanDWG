/* FastPlanDWG — AutoCAD ACI 256-Color Palette, Units & Text Cleaner
 * License: GPL-3.0-or-later
 */
(function (root) {
  'use strict';

  // Standard AutoCAD Color Index (ACI 1..255)
  // Exact primary colors 1..9 + full 256-color algorithmic AutoCAD RGB table
  const BASE_ACI = [
    '#ffffff', // 0 (ByBlock fallback)
    '#ff0000', // 1 Red
    '#ffff00', // 2 Yellow
    '#00ff00', // 3 Green
    '#00ffff', // 4 Cyan
    '#0000ff', // 5 Blue
    '#ff00ff', // 6 Magenta
    '#ffffff', // 7 White / Black (theme-adaptive)
    '#808080', // 8 Dark Gray
    '#c0c0c0'  // 9 Light Gray
  ];

  // AutoCAD 24-hue wheel for ACI 10..249 (each hue has 10 shades: 5 brightness x 2 saturation)
  const HUE_RGB = [
    [255, 0, 0], [255, 63, 0], [255, 127, 0], [255, 191, 0],
    [255, 255, 0], [191, 255, 0], [127, 255, 0], [63, 255, 0],
    [0, 255, 0], [0, 255, 63], [0, 255, 127], [0, 255, 191],
    [0, 255, 255], [0, 191, 255], [0, 127, 255], [0, 63, 255],
    [0, 0, 255], [63, 0, 255], [127, 0, 255], [191, 0, 255],
    [255, 0, 255], [255, 0, 191], [255, 0, 127], [255, 0, 63]
  ];
  const VAL_SCALE = [1.0, 0.8, 0.6, 0.5, 0.3];
  const GRAYS = ['#333333', '#545454', '#767676', '#989898', '#bababa', '#ffffff'];

  function toHex2(n) {
    const v = Math.max(0, Math.min(255, Math.round(n)));
    return (v < 16 ? '0' : '') + v.toString(16);
  }

  const ACI_TABLE = new Array(256);
  for (let i = 0; i < 10; i++) ACI_TABLE[i] = BASE_ACI[i];
  for (let i = 10; i <= 249; i++) {
    const hIdx = Math.floor((i - 10) / 10);
    const sub = (i - 10) % 10;
    const vScale = VAL_SCALE[Math.floor(sub / 2)];
    const halfSat = (sub % 2) === 1;
    const base = HUE_RGB[hIdx] || [255, 255, 255];
    let r = base[0], g = base[1], b = base[2];
    if (halfSat) {
      r = Math.round(r + (255 - r) * 0.5);
      g = Math.round(g + (255 - g) * 0.5);
      b = Math.round(b + (255 - b) * 0.5);
    }
    ACI_TABLE[i] = '#' + toHex2(r * vScale) + toHex2(g * vScale) + toHex2(b * vScale);
  }
  for (let i = 250; i <= 255; i++) ACI_TABLE[i] = GRAYS[i - 250];

  function aciToHex(aci) {
    const idx = Math.abs(Math.trunc(Number(aci) || 0));
    if (idx === 0 || idx === 256 || idx > 255) return '#ffffff';
    return ACI_TABLE[idx] || '#ffffff';
  }

  function trueColorToHex(rgbInt) {
    const n = Number(rgbInt);
    if (!Number.isFinite(n) || n < 0) return null;
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return '#' + toHex2(r) + toHex2(g) + toHex2(b);
  }

  function hexToRgb(hex) {
    if (!hex || hex.length < 7) return [255, 255, 255];
    return [
      parseInt(hex.slice(1, 3), 16) || 0,
      parseInt(hex.slice(3, 5), 16) || 0,
      parseInt(hex.slice(5, 7), 16) || 0
    ];
  }

  // Theme-adaptive color mapper: keeps AutoCAD drawings crisp on both Dark (#101419) & White Paper (#f8fafc)
  function mapColorForTheme(hex, isDark) {
    const [r, g, b] = hexToRgb(hex);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

    if (isDark) {
      // Pure black or very dark grays -> crisp CAD white/light gray
      if (lum < 0.14 && sat < 0.15) return '#e8eef5';
      // Pure dark blue (ACI 5) is hard to see on dark canvas -> brighten slightly
      if (r < 40 && g < 40 && b > 160) return '#5ca8ff';
      return hex;
    } else {
      // White / near-white -> crisp engineering ink dark
      if (lum > 0.88 && sat < 0.16) return '#111827';
      // Bright yellow / cyan / lime / pure green lose contrast on white paper -> deepen luminance while keeping hue
      if (lum > 0.52) {
        const f = lum > 0.72 ? 0.54 : 0.64;
        return '#' + toHex2(r * f) + toHex2(g * f) + toHex2(b * f);
      }
      return hex;
    }
  }

  // AutoCAD $INSUNITS mapping
  const INSUNITS_MAP = {
    0: { key: 'unitless', label: 'units', toMeters: 1 },
    1: { key: 'in', label: 'in', toMeters: 0.0254 },
    2: { key: 'ft', label: 'ft', toMeters: 0.3048 },
    3: { key: 'mi', label: 'mi', toMeters: 1609.344 },
    4: { key: 'mm', label: 'mm', toMeters: 0.001 },
    5: { key: 'cm', label: 'cm', toMeters: 0.01 },
    6: { key: 'm', label: 'm', toMeters: 1 },
    7: { key: 'km', label: 'km', toMeters: 1000 },
    8: { key: 'uin', label: 'µin', toMeters: 2.54e-8 },
    9: { key: 'mil', label: 'mil', toMeters: 2.54e-5 },
    10: { key: 'yd', label: 'yd', toMeters: 0.9144 },
    14: { key: 'dm', label: 'dm', toMeters: 0.1 }
  };

  function getUnitSpec(code) {
    return INSUNITS_MAP[Number(code)] || INSUNITS_MAP[0];
  }

  // Strip AutoCAD MTEXT formatting codes & decode DXF %% special symbols
  function cleanCadText(raw) {
    if (raw == null) return '';
    let s = String(raw);
    if (!s) return '';

    // Decode \U+XXXX unicode escapes
    s = s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => {
      try { return String.fromCharCode(parseInt(h, 16)); } catch { return ''; }
    });

    // Decode AutoCAD %% special codes
    s = s
      .replace(/%%[cC]/g, 'Ø')
      .replace(/%%[dD]/g, '°')
      .replace(/%%[pP]/g, '±')
      .replace(/%%[oOuUkK]/g, '')
      .replace(/%%(\d{3})/g, (_, d) => String.fromCharCode(parseInt(d, 10) || 32));

    // MTEXT paragraph / non-breaking space / stacked fractions
    s = s
      .replace(/\\P/g, '\n')
      .replace(/\\~/g, ' ')
      .replace(/\\S([^;^#\/]+)[\/^#]([^;]*);/g, '$1/$2')
      // Formatting controls like \fArial|b0|i0|c0|p34; \H2.5x; \C1; \W0.8; \Q15; \A1; \T1.2; \p...;
      .replace(/\\[fFHWCQATp][^;]*;/g, '')
      .replace(/\\[LlOoKk]/g, '')
      .replace(/\\([\\{}])/g, '$1')
      .replace(/[{}]/g, '');

    return s.trim();
  }

  const CadAci = {
    ACI_TABLE,
    aciToHex,
    trueColorToHex,
    mapColorForTheme,
    getUnitSpec,
    cleanCadText
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CadAci;
  }
  root.CadAci = CadAci;
})(typeof globalThis !== 'undefined' ? globalThis : self);
