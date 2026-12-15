/* FastPlanDWG — 60-120 FPS Dual-Layer Spatial CAD Canvas Renderer
 * Features:
 * - Full-sheet offscreen backing cache for 120 FPS pinch-zoom & pan
 * - Crisp spatial-grid live viewport vector redraw on zoom settle
 * - AutoCAD Dark (#101419) & Crisp White Paper (#f8fafc) themes
 * - Instant O(1) Layer visibility filtering
 * - Measure Distance / Polygon Area + Magnetic OSNAP (Endpoint / Midpoint / Center)
 * - Text Search Pinpoint with animated amber radar pulse
 * License: GPL-3.0-or-later
 */
(function (root) {
  'use strict';

  const Aci = root.CadAci;
  const Geom = root.CadGeometry;

  class CadRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.scene = null;
      this.layoutIdx = 0;
      this.layout = null;

      // Camera: worldToScreen rotates around (viewW/2, viewH/2) by camAngle (CW radians)
      this.camX = 0;
      this.camY = 0;
      this.camAngle = 0;
      this.zoom = 1;
      this.minZoom = 1e-6;
      this.maxZoom = 1e6;
      this.viewW = 360;
      this.viewH = 640;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);

      this.isDark = true;
      this.themeColors = [];
      this.layerVis = new Uint8Array(0);

      // Full-retina viewport snapshot cache (0.00px jump during full-map gestures on huge DWGs)
      this.snapCanvas = document.createElement('canvas');
      this.snapCtx = this.snapCanvas.getContext('2d', { alpha: false });
      this.snapState = null; // { camX, camY, zoom, viewW, viewH, isDark, layoutIdx }
      this.snapValid = false;

      this.isInteracting = false;
      this.gestureActive = false;
      this._settleTimer = null;
      this._lastSnapRefreshMs = 0;
      this._rafId = 0;
      this._dirty = false;

      // Search highlight state
      this.searchHighlight = null; // { x, y, h, text, startTime }

      // Measure & OSNAP state
      this.measure = {
        active: false,
        mode: 'dist', // 'dist' | 'area'
        snapEnabled: true,
        points: [],   // [{ x, y, snapKind }]
        hoverPt: null, // { x, y, snapKind }
        unitOverride: 'auto' // 'auto' | 'm' | 'mm' | 'cm' | 'ft' | 'in'
      };

      // Deduplication stamp arrays for spatial grid queries
      this._segStamp = new Uint32Array(0);
      this._circStamp = new Uint32Array(0);
      this._curStamp = 1;
    }

    resize(w, h) {
      this.viewW = Math.max(1, Math.floor(w));
      this.viewH = Math.max(1, Math.floor(h));
      this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      this.canvas.width = Math.floor(this.viewW * this.dpr);
      this.canvas.height = Math.floor(this.viewH * this.dpr);
      this.canvas.style.width = this.viewW + 'px';
      this.canvas.style.height = this.viewH + 'px';
      this.requestDraw();
    }

    setTheme(isDark) {
      this.isDark = !!isDark;
      this.rebuildThemeColors();
      this.snapValid = false;
      this.requestDraw();
    }

    rebuildThemeColors() {
      if (!this.scene) return;
      this.themeColors = this.scene.colors.map(hex => Aci.mapColorForTheme(hex, this.isDark));
    }

    setScene(scene) {
      this.scene = scene;
      this.layerVis = new Uint8Array(scene.layers.length);
      for (let i = 0; i < scene.layers.length; i++) {
        this.layerVis[i] = scene.layers[i].visible ? 1 : 0;
      }
      this.rebuildThemeColors();
      this.searchHighlight = null;
      this.camAngle = 0;
      this.clearMeasure();
      this.setLayout(0);
    }

    setLayout(idx) {
      if (!this.scene || !this.scene.layouts.length) return;
      this.layoutIdx = Math.max(0, Math.min(this.scene.layouts.length - 1, idx));
      this.layout = this.scene.layouts[this.layoutIdx];
      if (!this.layout.grid) {
        Geom.buildSpatialIndex(this.layout);
      }
      if (this._segStamp.length < this.layout.segCount) {
        this._segStamp = new Uint32Array(this.layout.segCount + 16);
        this._curStamp = 1;
      }
      if (this._circStamp.length < (this.layout.circCount || 0)) {
        this._circStamp = new Uint32Array((this.layout.circCount || 0) + 16);
        this._curStamp = 1;
      }
      this.snapValid = false;
      this.fitView();
    }

    setLayerVisible(layerId, visible) {
      if (!this.scene || layerId < 0 || layerId >= this.layerVis.length) return;
      this.scene.layers[layerId].visible = !!visible;
      this.layerVis[layerId] = visible ? 1 : 0;
      this.snapValid = false;
      this.requestDraw();
    }

    setAllLayersVisible(visible) {
      if (!this.scene) return;
      const v = visible ? 1 : 0;
      for (let i = 0; i < this.scene.layers.length; i++) {
        this.scene.layers[i].visible = !!visible;
        this.layerVis[i] = v;
      }
      this.snapValid = false;
      this.requestDraw();
    }

    fitView(resetRot) {
      if (!this.layout) return;
      if (resetRot) this.camAngle = 0;
      const b = this.layout.viewBounds || this.layout.fullBounds;
      const bw = Math.max(1e-6, b.maxX - b.minX);
      const bh = Math.max(1e-6, b.maxY - b.minY);
      // Account for current camAngle so rotating a landscape plan 90° fills the vertical phone screen!
      const ca = Math.abs(Math.cos(this.camAngle));
      const sa = Math.abs(Math.sin(this.camAngle));
      const rotW = bw * ca + bh * sa;
      const rotH = bw * sa + bh * ca;
      const padW = Math.max(40, this.viewW - 28);
      const padH = Math.max(40, this.viewH - 128);
      this.camX = (b.minX + b.maxX) * 0.5;
      this.camY = (b.minY + b.maxY) * 0.5;
      this.zoom = Math.min(padW / rotW, padH / rotH);
      this.fitZoom = this.zoom;
      this.minZoom = this.zoom * 0.12;
      this.maxZoom = this.zoom * 5000;
      this.isInteracting = false;
      this.gestureActive = false;
      this.snapValid = false;
      this.requestDraw();
    }

    getRotationDeg() {
      let deg = (this.camAngle * 180 / Math.PI) % 360;
      if (deg < 0) deg += 360;
      if (Math.abs(deg - 360) < 0.05 || Math.abs(deg) < 0.05) deg = 0;
      return deg;
    }

    setRotationDeg(deg, fromSlider) {
      const norm = ((Number(deg) || 0) % 360 + 360) % 360;
      this.camAngle = norm * Math.PI / 180;
      if (fromSlider) {
        this.gestureActive = true;
        this.isInteracting = true;
      } else {
        this.isInteracting = false;
        this.gestureActive = false;
        this.snapValid = false;
      }
      this.requestDraw();
    }

    rotateByDeg(deltaDeg) {
      const next = (this.getRotationDeg() + deltaDeg + 360) % 360;
      this.setRotationDeg(Math.round(next), false);
    }

    worldToScreen(wx, wy) {
      const ux = (wx - this.camX) * this.zoom;
      const uy = -(wy - this.camY) * this.zoom;
      if (!this.camAngle) {
        return { x: this.viewW * 0.5 + ux, y: this.viewH * 0.5 + uy };
      }
      const c = Math.cos(this.camAngle);
      const s = Math.sin(this.camAngle);
      return {
        x: this.viewW * 0.5 + (ux * c - uy * s),
        y: this.viewH * 0.5 + (ux * s + uy * c)
      };
    }

    screenToWorld(sx, sy) {
      const px = sx - this.viewW * 0.5;
      const py = sy - this.viewH * 0.5;
      if (!this.camAngle) {
        return {
          x: this.camX + px / this.zoom,
          y: this.camY - py / this.zoom
        };
      }
      const c = Math.cos(this.camAngle);
      const s = Math.sin(this.camAngle);
      const ux = px * c + py * s;
      const uy = -px * s + py * c;
      return {
        x: this.camX + ux / this.zoom,
        y: this.camY - uy / this.zoom
      };
    }

    panBy(dxScreen, dyScreen) {
      const c = Math.cos(this.camAngle);
      const s = Math.sin(this.camAngle);
      const ux = dxScreen * c + dyScreen * s;
      const uy = -dxScreen * s + dyScreen * c;
      this.camX -= ux / this.zoom;
      this.camY += uy / this.zoom;
      this.markInteracting();
      this.requestDraw();
    }

    zoomAt(factor, screenX, screenY) {
      const before = this.screenToWorld(screenX, screenY);
      const newZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
      this.setCameraPinned(before.x, before.y, screenX, screenY, newZoom, false, this.camAngle);
    }

    focusWorldPoint(wx, wy, targetWorldSpan) {
      this.camX = wx;
      this.camY = wy;
      if (targetWorldSpan && targetWorldSpan > 0) {
        const desired = Math.min(this.viewW, this.viewH) * 0.42 / targetWorldSpan;
        this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, Math.max(this.zoom, desired)));
      }
      this.isInteracting = false;
      this.gestureActive = false;
      this.requestDraw();
    }

    // Pin exact world coordinate (wx, wy) directly under screen point (sx, sy) at target zoom & angle
    setCameraPinned(wx, wy, sx, sy, newZoom, fromTouch, newAngle) {
      const z = Math.max(this.minZoom, Math.min(this.maxZoom, newZoom));
      this.zoom = z;
      if (newAngle !== undefined && Number.isFinite(newAngle)) {
        this.camAngle = newAngle;
      }
      const px = sx - this.viewW * 0.5;
      const py = sy - this.viewH * 0.5;
      const c = Math.cos(this.camAngle);
      const s = Math.sin(this.camAngle);
      const ux = px * c + py * s;
      const uy = -px * s + py * c;
      this.camX = wx - ux / z;
      this.camY = wy + uy / z;
      if (fromTouch) {
        this.gestureActive = true;
        this.isInteracting = true;
        if (this._settleTimer) {
          clearTimeout(this._settleTimer);
          this._settleTimer = null;
        }
      } else {
        this.markInteracting();
      }
      this.requestDraw();
    }

    markInteracting() {
      this.isInteracting = true;
      if (this._settleTimer) clearTimeout(this._settleTimer);
      this._settleTimer = setTimeout(() => {
        if (this.gestureActive) return; // Never interrupt an active finger drag/pinch!
        this.isInteracting = false;
        this.requestDraw();
      }, 140);
    }

    endInteractionNow() {
      this.gestureActive = false;
      if (this._settleTimer) {
        clearTimeout(this._settleTimer);
        this._settleTimer = null;
      }
      if (this.isInteracting) {
        this.isInteracting = false;
        this.requestDraw();
      }
    }

    clearMeasure() {
      this.measure.points = [];
      this.measure.hoverPt = null;
      this.requestDraw();
    }

    // Find nearest magnetic OSNAP point within pixel radius
    findSnapPoint(screenX, screenY, pxRadius) {
      if (!this.layout || !this.layout.grid || !this.measure.snapEnabled) return null;
      const g = this.layout.grid;
      const wPt = this.screenToWorld(screenX, screenY);
      const worldR = (pxRadius || 24) / this.zoom;
      const c0 = Math.max(0, Math.min(g.N - 1, Math.floor((wPt.x - worldR - g.minX) * g.invX)));
      const c1 = Math.min(g.N - 1, Math.max(0, Math.floor((wPt.x + worldR - g.minX) * g.invX)));
      const r0 = Math.max(0, Math.min(g.N - 1, Math.floor((wPt.y - worldR - g.minY) * g.invY)));
      const r1 = Math.min(g.N - 1, Math.max(0, Math.floor((wPt.y + worldR - g.minY) * g.invY)));

      const sc = this.layout.snapCoords;
      const sk = this.layout.snapKind;
      const sl = this.layout.snapLayer;
      const vis = this.layerVis;
      const maxD2 = worldR * worldR;

      let bestD2 = maxD2;
      let best = null;
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * g.N;
        for (let c = c0; c <= c1; c++) {
          const arr = g.snapBuckets[rowOff + c];
          if (!arr) continue;
          for (let k = 0; k < arr.length; k++) {
            const idx = arr[k];
            if (!vis[sl[idx]]) continue;
            const sx = sc[idx * 2], sy = sc[idx * 2 + 1];
            const dx = sx - wPt.x, dy = sy - wPt.y;
            const d2 = dx * dx + dy * dy;
            // Slightly prefer exact endpoints (kind=0) over midpoints (kind=1)
            const weight = sk[idx] === 0 ? 0.85 : 1.0;
            if (d2 * weight < bestD2) {
              bestD2 = d2 * weight;
              best = { x: sx, y: sy, snapKind: sk[idx] };
            }
          }
        }
      }
      return best;
    }

    // Format distance / area cleanly using drawing units or manual unit override
    getMeasureStats() {
      const pts = this.measure.points;
      const meta = this.scene ? this.scene.meta : { unitLabel: 'units', unitToMeters: 1, unitKey: 'unitless' };
      const ov = this.measure.unitOverride;
      let mult = 1;
      let label = meta.unitLabel || 'units';

      if (ov && ov !== 'auto') {
        const toM = meta.unitToMeters || 1;
        if (ov === 'm') { mult = toM; label = 'm'; }
        else if (ov === 'mm') { mult = toM * 1000; label = 'mm'; }
        else if (ov === 'cm') { mult = toM * 100; label = 'cm'; }
        else if (ov === 'ft') { mult = toM / 0.3048; label = 'ft'; }
        else if (ov === 'in') { mult = toM / 0.0254; label = 'in'; }
      }

      let totalDist = 0;
      let lastSeg = 0;
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) * mult;
        totalDist += d;
        lastSeg = d;
      }

      let area = 0;
      let perimeter = totalDist;
      if (pts.length >= 3) {
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          sum += a.x * b.y - b.x * a.y;
        }
        area = Math.abs(sum) * 0.5 * mult * mult;
        perimeter += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) * mult;
      }

      return { count: pts.length, totalDist, lastSeg, area, perimeter, unit: label };
    }

    // Capture crisp full-retina viewport snapshot after a settled live vector draw
    _captureViewportSnapshot() {
      if (!this.canvas.width || !this.canvas.height) return;
      if (this.snapCanvas.width !== this.canvas.width || this.snapCanvas.height !== this.canvas.height) {
        this.snapCanvas.width = this.canvas.width;
        this.snapCanvas.height = this.canvas.height;
      }
      this.snapCtx.drawImage(this.canvas, 0, 0);
      this.snapState = {
        camX: this.camX,
        camY: this.camY,
        camAngle: this.camAngle,
        zoom: this.zoom,
        viewW: this.viewW,
        viewH: this.viewH,
        isDark: this.isDark,
        layoutIdx: this.layoutIdx
      };
      this.snapValid = true;
      this._lastSnapRefreshMs = performance.now();
    }

    _getWorldViewportBounds() {
      const p0 = this.screenToWorld(0, 0);
      const p1 = this.screenToWorld(this.viewW, 0);
      const p2 = this.screenToWorld(this.viewW, this.viewH);
      const p3 = this.screenToWorld(0, this.viewH);
      return {
        vMinX: Math.min(p0.x, p1.x, p2.x, p3.x),
        vMaxX: Math.max(p0.x, p1.x, p2.x, p3.x),
        vMinY: Math.min(p0.y, p1.y, p2.y, p3.y),
        vMaxY: Math.max(p0.y, p1.y, p2.y, p3.y)
      };
    }

    _getVisibleGridFraction() {
      const g = this.layout && this.layout.grid;
      if (!g) return 1;
      const { vMinX, vMaxX, vMinY, vMaxY } = this._getWorldViewportBounds();
      const c0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinX - g.minX) * g.invX)));
      const c1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxX - g.minX) * g.invX)));
      const r0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinY - g.minY) * g.invY)));
      const r1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxY - g.minY) * g.invY)));
      return ((c1 - c0 + 1) * (r1 - r0 + 1)) / (g.N * g.N);
    }

    // Returns: 'snapshot' (120 FPS GPU blit), 'refresh_snapshot' (1 throttled sharp recapture), or 'live'
    _pickRenderMode() {
      if (!this.isInteracting || !this.layout) return 'live';
      const totalGeom = this.layout.segCount + (this.layout.circCount || 0);
      if (totalGeom <= 18000) return 'live';

      const visFrac = this._getVisibleGridFraction();
      // Zoomed deep into a local neighborhood (< 16% of map): live spatial vectors take <3ms & stay 100% razor-sharp!
      if (visFrac < 0.16) return 'live';

      const s = this.snapState;
      const snapOk = this.snapValid && s &&
        s.viewW === this.viewW && s.viewH === this.viewH &&
        s.isDark === this.isDark && s.layoutIdx === this.layoutIdx;
      if (!snapOk) return 'refresh_snapshot';

      // During continuous huge zoom-out -> zoom-in pinch:
      // NEVER drop to live-per-frame while visFrac >= 0.16 (which caused 200ms freezes on every pinch frame!).
      // Instead keep 120 FPS GPU blit, and only do ONE throttled snapshot refresh every >=280ms if stretched >3.2x!
      const ratio = this.zoom / s.zoom;
      if (ratio > 3.2 && (performance.now() - this._lastSnapRefreshMs) > 280) {
        return 'refresh_snapshot';
      }
      return 'snapshot';
    }

    _drawFills(ctx, vMinX, vMinY, vMaxX, vMaxY, zoom, ox, oy) {
      const fills = this.layout.fills;
      if (!fills || !fills.length) return;
      const vis = this.layerVis;
      const cols = this.themeColors;
      for (let i = 0; i < fills.length; i++) {
        const f = fills[i];
        if (!vis[f.layerIdx]) continue;
        const pts = f.pts;
        if (pts.length < 6) continue;
        // Quick bbox cull
        let fx0 = pts[0], fx1 = pts[0], fy0 = pts[1], fy1 = pts[1];
        for (let k = 2; k < pts.length; k += 2) {
          if (pts[k] < fx0) fx0 = pts[k]; else if (pts[k] > fx1) fx1 = pts[k];
          if (pts[k + 1] < fy0) fy0 = pts[k + 1]; else if (pts[k + 1] > fy1) fy1 = pts[k + 1];
        }
        if (fx1 < vMinX || fx0 > vMaxX || fy1 < vMinY || fy0 > vMaxY) continue;
        ctx.save();
        ctx.globalAlpha = f.alpha || 0.5;
        ctx.fillStyle = cols[f.colorIdx] || '#ffffff';
        ctx.beginPath();
        const rings = f.rings;
        if (rings && rings.length > 1) {
          // Hatch with islands: every ring is a sub-path, even-odd keeps the inner rings empty
          for (let r = 0; r < rings.length; r++) {
            const st = rings[r], en = r + 1 < rings.length ? rings[r + 1] : pts.length;
            if (en - st < 6) continue;
            ctx.moveTo(pts[st] * zoom + ox, oy - pts[st + 1] * zoom);
            for (let k = st + 2; k < en; k += 2) ctx.lineTo(pts[k] * zoom + ox, oy - pts[k + 1] * zoom);
            ctx.closePath();
          }
          ctx.fill('evenodd');
        } else {
          ctx.moveTo(pts[0] * zoom + ox, oy - pts[1] * zoom);
          for (let k = 2; k < pts.length; k += 2) {
            ctx.lineTo(pts[k] * zoom + ox, oy - pts[k + 1] * zoom);
          }
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _drawAllSegmentsBatched(ctx, zoom, ox, oy) {
      const lo = this.layout;
      const count = lo.segCount;
      if (!count) return;
      const sc = lo.segCoords;
      const sl = lo.segLayer;
      const scol = lo.segColor;
      const sd = lo.segDash;
      const sw = lo.segWidth;
      const vis = this.layerVis;
      const cols = this.themeColors;

      // Batch thin solid lines by color for blazing fast single-stroke draws
      const byColor = new Map();
      const special = [];
      for (let i = 0; i < count; i++) {
        if (!vis[sl[i]]) continue;
        const wPx = sw[i] * zoom;
        if (sd[i] !== 0 || wPx > 1.8) {
          special.push(i);
          continue;
        }
        const ci = scol[i];
        let arr = byColor.get(ci);
        if (!arr) { arr = []; byColor.set(ci, arr); }
        arr.push(i);
      }

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([]);
      ctx.lineWidth = 1.05;

      for (const [ci, arr] of byColor.entries()) {
        ctx.strokeStyle = cols[ci] || '#ffffff';
        ctx.beginPath();
        for (let k = 0; k < arr.length; k++) {
          const j = arr[k] * 4;
          ctx.moveTo(sc[j] * zoom + ox, oy - sc[j + 1] * zoom);
          ctx.lineTo(sc[j + 2] * zoom + ox, oy - sc[j + 3] * zoom);
        }
        ctx.stroke();
      }

      // Draw dashed or wide polyline segments
      for (let k = 0; k < special.length; k++) {
        const i = special[k];
        const j = i * 4;
        ctx.strokeStyle = cols[scol[i]] || '#ffffff';
        ctx.lineWidth = Math.max(1.05, Math.min(18, sw[i] * zoom));
        const d = sd[i];
        if (d === 1) ctx.setLineDash([6, 4]);
        else if (d === 2) ctx.setLineDash([10, 3, 2, 3]);
        else if (d === 3) ctx.setLineDash([2, 3]);
        else ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(sc[j] * zoom + ox, oy - sc[j + 1] * zoom);
        ctx.lineTo(sc[j + 2] * zoom + ox, oy - sc[j + 3] * zoom);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    _drawAllCirclesBatched(ctx, zoom, ox, oy) {
      const lo = this.layout;
      const count = lo.circCount || 0;
      if (!count) return;
      const cc = lo.circCoords;
      const cl = lo.circLayer;
      const ccol = lo.circColor;
      const vis = this.layerVis;
      const cols = this.themeColors;

      const byColor = new Map();
      for (let i = 0; i < count; i++) {
        if (!vis[cl[i]]) continue;
        const ci = ccol[i];
        let arr = byColor.get(ci);
        if (!arr) { arr = []; byColor.set(ci, arr); }
        arr.push(i);
      }

      ctx.lineWidth = 1.05;
      ctx.setLineDash([]);
      for (const [ci, arr] of byColor.entries()) {
        const col = cols[ci] || '#ffffff';
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.beginPath();
        let hasArcs = false;
        for (let k = 0; k < arr.length; k++) {
          const j = arr[k] * 3;
          const rPx = cc[j + 2] * zoom;
          const sx = cc[j] * zoom + ox;
          const sy = oy - cc[j + 1] * zoom;
          if (rPx < 1.1) {
            ctx.fillRect(sx - 0.7, sy - 0.7, 1.4, 1.4);
          } else {
            ctx.moveTo(sx + rPx, sy);
            ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
            hasArcs = true;
          }
        }
        if (hasArcs) ctx.stroke();
      }
    }

    _drawViewportCircles(ctx, vMinX, vMinY, vMaxX, vMaxY, zoom, ox, oy) {
      const lo = this.layout;
      const g = lo.grid;
      const count = lo.circCount || 0;
      if (!g || !count || !g.circBuckets) return;

      const c0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinX - g.minX) * g.invX)));
      const c1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxX - g.minX) * g.invX)));
      const r0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinY - g.minY) * g.invY)));
      const r1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxY - g.minY) * g.invY)));

      this._curStamp++;
      if (this._curStamp >= 0xfffffffe) {
        this._segStamp.fill(0);
        this._circStamp.fill(0);
        this._curStamp = 1;
      }
      const stamp = this._curStamp;
      const stamps = this._circStamp;
      const cc = lo.circCoords;
      const cl = lo.circLayer;
      const ccol = lo.circColor;
      const vis = this.layerVis;
      const cols = this.themeColors;

      const byColor = new Map();
      const visit = (i) => {
        if (stamps[i] === stamp) return;
        stamps[i] = stamp;
        if (!vis[cl[i]]) return;
        const j = i * 3;
        const cx = cc[j], cy = cc[j + 1], r = cc[j + 2];
        if (cx + r < vMinX || cx - r > vMaxX || cy + r < vMinY || cy - r > vMaxY) return;
        const ci = ccol[i];
        let arr = byColor.get(ci);
        if (!arr) { arr = []; byColor.set(ci, arr); }
        arr.push(i);
      };

      for (let i = 0; i < g.largeCircs.length; i++) visit(g.largeCircs[i]);
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * g.N;
        for (let c = c0; c <= c1; c++) {
          const arr = g.circBuckets[rowOff + c];
          if (!arr) continue;
          for (let k = 0; k < arr.length; k++) visit(arr[k]);
        }
      }

      ctx.lineWidth = 1.15;
      ctx.setLineDash([]);
      for (const [ci, arr] of byColor.entries()) {
        const col = cols[ci] || '#ffffff';
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.beginPath();
        let hasArcs = false;
        for (let k = 0; k < arr.length; k++) {
          const j = arr[k] * 3;
          const rPx = cc[j + 2] * zoom;
          const sx = cc[j] * zoom + ox;
          const sy = oy - cc[j + 1] * zoom;
          if (rPx < 1.15) {
            ctx.fillRect(sx - 0.85, sy - 0.85, 1.7, 1.7);
          } else {
            ctx.moveTo(sx + rPx, sy);
            ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
            hasArcs = true;
          }
        }
        if (hasArcs) ctx.stroke();
      }
    }

    _drawViewportSegments(ctx, vMinX, vMinY, vMaxX, vMaxY, zoom, ox, oy) {
      const lo = this.layout;
      const g = lo.grid;
      if (!g || !lo.segCount) return;

      const c0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinX - g.minX) * g.invX)));
      const c1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxX - g.minX) * g.invX)));
      const r0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinY - g.minY) * g.invY)));
      const r1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxY - g.minY) * g.invY)));

      this._curStamp++;
      if (this._curStamp >= 0xfffffffe) {
        this._segStamp.fill(0);
        this._curStamp = 1;
      }
      const stamp = this._curStamp;
      const stamps = this._segStamp;

      const sc = lo.segCoords;
      const sl = lo.segLayer;
      const scol = lo.segColor;
      const sd = lo.segDash;
      const sw = lo.segWidth;
      const vis = this.layerVis;
      const cols = this.themeColors;

      const byColor = new Map();
      const special = [];

      const visit = (i) => {
        if (stamps[i] === stamp) return;
        stamps[i] = stamp;
        if (!vis[sl[i]]) return;
        const j = i * 4;
        const x1 = sc[j], y1 = sc[j + 1], x2 = sc[j + 2], y2 = sc[j + 3];
        if (Math.max(x1, x2) < vMinX || Math.min(x1, x2) > vMaxX ||
            Math.max(y1, y2) < vMinY || Math.min(y1, y2) > vMaxY) return;
        const wPx = sw[i] * zoom;
        if (sd[i] !== 0 || wPx > 1.8) {
          special.push(i);
          return;
        }
        const ci = scol[i];
        let arr = byColor.get(ci);
        if (!arr) { arr = []; byColor.set(ci, arr); }
        arr.push(i);
      };

      for (let i = 0; i < g.largeSegs.length; i++) visit(g.largeSegs[i]);
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * g.N;
        for (let c = c0; c <= c1; c++) {
          const arr = g.segBuckets[rowOff + c];
          if (!arr) continue;
          for (let k = 0; k < arr.length; k++) visit(arr[k]);
        }
      }

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([]);
      ctx.lineWidth = 1.15;

      for (const [ci, arr] of byColor.entries()) {
        ctx.strokeStyle = cols[ci] || '#ffffff';
        ctx.beginPath();
        for (let k = 0; k < arr.length; k++) {
          const j = arr[k] * 4;
          ctx.moveTo(sc[j] * zoom + ox, oy - sc[j + 1] * zoom);
          ctx.lineTo(sc[j + 2] * zoom + ox, oy - sc[j + 3] * zoom);
        }
        ctx.stroke();
      }

      for (let k = 0; k < special.length; k++) {
        const i = special[k];
        const j = i * 4;
        ctx.strokeStyle = cols[scol[i]] || '#ffffff';
        ctx.lineWidth = Math.max(1.15, Math.min(24, sw[i] * zoom));
        const d = sd[i];
        if (d === 1) ctx.setLineDash([7, 4]);
        else if (d === 2) ctx.setLineDash([12, 3, 2, 3]);
        else if (d === 3) ctx.setLineDash([2, 3]);
        else ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(sc[j] * zoom + ox, oy - sc[j + 1] * zoom);
        ctx.lineTo(sc[j + 2] * zoom + ox, oy - sc[j + 3] * zoom);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    _drawTexts(ctx, vMinX, vMinY, vMaxX, vMaxY, zoom, ox, oy, maxBudget) {
      const texts = this.layout.texts;
      if (!texts || !texts.length) return;
      const vis = this.layerVis;
      const cols = this.themeColors;
      let drawn = 0;
      const limit = maxBudget || 2400;

      const drawOne = (t) => {
        if (!vis[t.layerIdx]) return;
        const pxH = t.h * zoom;
        if (pxH < 3.2) return; // Skip illegible microscopic text when zoomed far out
        const pad = t.h * Math.max(4, t.text.length * 0.7);
        if (t.x + pad < vMinX || t.x - pad > vMaxX || t.y + pad < vMinY || t.y - pad > vMaxY) return;
        if (++drawn > limit) return;

        const sx = t.x * zoom + ox;
        const sy = oy - t.y * zoom;
        const fontPx = Math.min(180, pxH * 1.15);

        ctx.save();
        ctx.translate(sx, sy);
        if (t.rot) ctx.rotate(-t.rot);
        ctx.font = `${fontPx.toFixed(1)}px "Segoe UI", Roboto, Arial, sans-serif`;
        ctx.fillStyle = cols[t.colorIdx] || '#ffffff';
        ctx.textAlign = t.halign === 1 || t.halign === 4 ? 'center' : (t.halign === 2 ? 'right' : 'left');
        ctx.textBaseline = t.valign === 3 ? 'top' : (t.valign === 2 ? 'middle' : 'alphabetic');

        if (t.text.includes('\n')) {
          const lines = t.text.split('\n');
          const lh = fontPx * 1.22;
          for (let li = 0; li < lines.length; li++) {
            ctx.fillText(lines[li], 0, li * lh);
          }
        } else {
          ctx.fillText(t.text, 0, 0);
        }
        ctx.restore();
      };

      const g = this.layout.grid;
      if (g && g.textBuckets && texts.length > 2000) {
        const margin = Math.max((vMaxX - vMinX) * 0.08, (vMaxY - vMinY) * 0.08);
        const c0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinX - margin - g.minX) * g.invX)));
        const c1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxX + margin - g.minX) * g.invX)));
        const r0 = Math.max(0, Math.min(g.N - 1, Math.floor((vMinY - margin - g.minY) * g.invY)));
        const r1 = Math.min(g.N - 1, Math.max(0, Math.floor((vMaxY + margin - g.minY) * g.invY)));
        for (let r = r0; r <= r1 && drawn <= limit; r++) {
          const rowOff = r * g.N;
          for (let c = c0; c <= c1 && drawn <= limit; c++) {
            const arr = g.textBuckets[rowOff + c];
            if (!arr) continue;
            for (let k = 0; k < arr.length && drawn <= limit; k++) {
              drawOne(texts[arr[k]]);
            }
          }
        }
      } else {
        for (let i = 0; i < texts.length && drawn <= limit; i++) {
          drawOne(texts[i]);
        }
      }
    }

    _drawOverlays(ctx) {
      // 1. Search highlight amber pulsing radar
      if (this.searchHighlight) {
        const sh = this.searchHighlight;
        const pt = this.worldToScreen(sh.x, sh.y);
        const age = (performance.now() - sh.startTime) * 0.001;
        const pulse = (age * 1.4) % 1;

        ctx.save();
        ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - pulse) * 0.9})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 14 + pulse * 34, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Crisp label pill above target
        const label = sh.text.length > 28 ? sh.text.slice(0, 27) + '…' : sh.text;
        ctx.font = '600 12px "Segoe UI", Roboto, sans-serif';
        const tw = ctx.measureText(label).width;
        const bx = pt.x - tw * 0.5 - 8;
        const by = pt.y - 38;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, tw + 16, 22, 6) : ctx.rect(bx, by, tw + 16, 22);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fef3c7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, pt.x, by + 11);
        ctx.restore();

        if (age < 4.5) {
          this.requestDraw();
        }
      }

      // 2. Measure Tool Overlay (Distance & Polygon Area + Magnetic OSNAP)
      const m = this.measure;
      if (!m.active) return;

      const pts = m.points;
      const stats = this.getMeasureStats();
      ctx.save();

      if (pts.length >= 3 && m.mode === 'area') {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.beginPath();
        const p0 = this.worldToScreen(pts[0].x, pts[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < pts.length; i++) {
          const pi = this.worldToScreen(pts[i].x, pts[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
        ctx.closePath();
        ctx.fill();
      }

      if (pts.length >= 2) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        const p0 = this.worldToScreen(pts[0].x, pts[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < pts.length; i++) {
          const pi = this.worldToScreen(pts[i].x, pts[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
        if (m.mode === 'area' && pts.length >= 3) ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);

        // Segment length badges
        const segTotal = (m.mode === 'area' && pts.length >= 3) ? pts.length : pts.length - 1;
        for (let i = 0; i < segTotal; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const sa = this.worldToScreen(a.x, a.y);
          const sb = this.worldToScreen(b.x, b.y);
          if (Math.hypot(sb.x - sa.x, sb.y - sa.y) < 38) continue;
          const rawD = Math.hypot(b.x - a.x, b.y - a.y);
          const dVal = stats.totalDist > 0
            ? rawD * (stats.totalDist / Math.max(1e-12, pts.slice(1).reduce((acc, p, idx) => acc + Math.hypot(p.x - pts[idx].x, p.y - pts[idx].y), 0)))
            : rawD;
          const lbl = `${dVal >= 100 ? dVal.toFixed(1) : dVal.toFixed(2)} ${stats.unit}`;
          const mx = (sa.x + sb.x) * 0.5;
          const my = (sa.y + sb.y) * 0.5;
          ctx.font = '600 11px "Segoe UI", Roboto, sans-serif';
          const tw = ctx.measureText(lbl).width;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(mx - tw * 0.5 - 6, my - 10, tw + 12, 20, 5) : ctx.rect(mx - tw * 0.5 - 6, my - 10, tw + 12, 20);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#e0f2fe';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, mx, my);
        }
      }

      // Draw picked vertices with CAD OSNAP marker style
      for (let i = 0; i < pts.length; i++) {
        const sp = this.worldToScreen(pts[i].x, pts[i].y);
        const snapped = pts[i].snapKind != null && pts[i].snapKind >= 0;
        ctx.fillStyle = snapped ? '#22c55e' : '#38bdf8';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Number badge
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10px "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), sp.x, sp.y - 13);
      }

      // Magnetic OSNAP live reticle (Square = Endpoint, Triangle = Midpoint, Circle = Center)
      if (m.hoverPt) {
        const hp = this.worldToScreen(m.hoverPt.x, m.hoverPt.y);
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2;
        if (m.hoverPt.snapKind === 0) {
          ctx.strokeRect(hp.x - 7, hp.y - 7, 14, 14);
        } else if (m.hoverPt.snapKind === 1) {
          ctx.beginPath();
          ctx.moveTo(hp.x, hp.y - 8);
          ctx.lineTo(hp.x + 7, hp.y + 6);
          ctx.lineTo(hp.x - 7, hp.y + 6);
          ctx.closePath();
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, 7, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    requestDraw() {
      if (this._dirty) return;
      this._dirty = true;
      this._rafId = requestAnimationFrame(() => {
        this._dirty = false;
        this.renderNow();
      });
    }

    renderNow() {
      const ctx = this.ctx;
      const dpr = this.dpr;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = this.isDark ? '#101419' : '#f8fafc';
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      if (!this.layout) {
        ctx.restore();
        return;
      }

      const renderMode = this._pickRenderMode();
      if (renderMode === 'snapshot') {
        // Exact 0.00px-jump full-retina viewport snapshot transform (120 FPS Pan + Zoom + 360° Rotation!)
        const s = this.snapState;
        const sc = this.zoom / s.zoom;
        const anchor = this.worldToScreen(s.camX, s.camY);
        const dAng = this.camAngle - (s.camAngle || 0);
        ctx.save();
        ctx.translate(anchor.x, anchor.y);
        if (dAng) ctx.rotate(dAng);
        if (sc !== 1) ctx.scale(sc, sc);
        ctx.drawImage(this.snapCanvas, -this.viewW * 0.5, -this.viewH * 0.5, this.viewW, this.viewH);
        ctx.restore();
      } else {
        // Crisp live spatial-grid vector render (supports exact 360° rotation with zero corner clipping!)
        const { vMinX, vMaxX, vMinY, vMaxY } = this._getWorldViewportBounds();
        const ox = this.viewW * 0.5 - this.camX * this.zoom;
        const oy = this.viewH * 0.5 + this.camY * this.zoom;

        ctx.save();
        if (this.camAngle) {
          ctx.translate(this.viewW * 0.5, this.viewH * 0.5);
          ctx.rotate(this.camAngle);
          ctx.translate(-this.viewW * 0.5, -this.viewH * 0.5);
        }
        this._drawFills(ctx, vMinX, vMinY, vMaxX, vMaxY, this.zoom, ox, oy);
        this._drawViewportSegments(ctx, vMinX, vMinY, vMaxX, vMaxY, this.zoom, ox, oy);
        this._drawViewportCircles(ctx, vMinX, vMinY, vMaxX, vMaxY, this.zoom, ox, oy);
        this._drawTexts(ctx, vMinX, vMinY, vMaxX, vMaxY, this.zoom, ox, oy, 2600);
        ctx.restore();

        if (!this.isInteracting || renderMode === 'refresh_snapshot') {
          // Recapture crisp geometry-only snapshot so continuous zoom-out -> zoom-in stays sharp AND 120 FPS!
          this._captureViewportSnapshot();
        }
      }

      this._drawOverlays(ctx);
      ctx.restore();
    }
  }

  root.CadRenderer = CadRenderer;
})(typeof globalThis !== 'undefined' ? globalThis : self);
