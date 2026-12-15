/* FastPlanDWG — High-Performance CAD Geometry Tessellator & Layout Scene Builder
 * Converts DwgDatabase (from GNU LibreDWG WASM or DxfParser) into compact,
 * transferable flat TypedArrays + Layer Table + Multi-Layout Scenes.
 * License: GPL-3.0-or-later
 */
(function (root) {
  'use strict';

  const Aci = root.CadAci || (typeof require === 'function' ? require('./cad_aci.js') : null);

  function normAngleRad(a) {
    if (!Number.isFinite(a)) return 0;
    return a;
  }

  // 2D Affine Matrix [a, b, c, d, tx, ty] : x' = a*x + c*y + tx, y' = b*x + d*y + ty
  const ID_MAT = [1, 0, 0, 1, 0, 0];

  function mulMat(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function txX(m, x, y) { return m[0] * x + m[2] * y + m[4]; }
  function txY(m, x, y) { return m[1] * x + m[3] * y + m[5]; }
  function matScale(m) {
    const sx = Math.hypot(m[0], m[1]);
    const sy = Math.hypot(m[2], m[3]);
    return (sx + sy) * 0.5 || 1;
  }

  function guessDashCode(ltName) {
    if (!ltName) return 0;
    const u = String(ltName).toUpperCase();
    if (!u || u === 'CONTINUOUS' || u === 'BYLAYER' || u === 'BYBLOCK') return 0;
    if (u.includes('CENTER') || u.includes('DASHDOT') || u.includes('PHANTOM')) return 2;
    if (u.includes('DOT')) return 3;
    if (u.includes('DASH') || u.includes('HIDDEN') || u.includes('BORDER') || u.includes('DIVIDE')) return 1;
    return 0;
  }

  // Growable typed numeric buffer for zero-GC-pressure accumulation
  class NumBuf {
    constructor(initCap) {
      this.data = new Float64Array(initCap || 4096);
      this.len = 0;
    }
    ensure(extra) {
      const need = this.len + extra;
      if (need <= this.data.length) return;
      let cap = this.data.length * 2;
      while (cap < need) cap *= 2;
      const next = new Float64Array(cap);
      next.set(this.data.subarray(0, this.len));
      this.data = next;
    }
    push2(a, b) {
      this.ensure(2);
      const i = this.len;
      this.data[i] = a;
      this.data[i + 1] = b;
      this.len = i + 2;
    }
    push3(a, b, c) {
      this.ensure(3);
      const i = this.len;
      this.data[i] = a;
      this.data[i + 1] = b;
      this.data[i + 2] = c;
      this.len = i + 3;
    }
    push4(a, b, c, d) {
      this.ensure(4);
      const i = this.len;
      this.data[i] = a;
      this.data[i + 1] = b;
      this.data[i + 2] = c;
      this.data[i + 3] = d;
      this.len = i + 4;
    }
    toTyped() { return this.data.slice(0, this.len); }
  }

  class IntBuf {
    constructor(Ctor, initCap) {
      this.Ctor = Ctor;
      this.data = new Ctor(initCap || 2048);
      this.len = 0;
    }
    push(v) {
      if (this.len >= this.data.length) {
        const next = new this.Ctor(this.data.length * 2);
        next.set(this.data);
        this.data = next;
      }
      this.data[this.len++] = v;
    }
    toTyped() { return this.data.slice(0, this.len); }
  }

  // Tessellate a polyline bulge segment between (x1,y1) and (x2,y2)
  function tessellateBulge(x1, y1, x2, y2, bulge, outPts) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-11 || !Number.isFinite(bulge) || Math.abs(bulge) < 1e-7) {
      outPts.push(x2, y2);
      return;
    }
    const theta = 4 * Math.atan(bulge);
    const sinHalf = Math.sin(theta * 0.5);
    if (Math.abs(sinHalf) < 1e-9) {
      outPts.push(x2, y2);
      return;
    }
    const radius = Math.abs(chord / (2 * sinHalf));
    const sagitta = Math.abs(bulge) * chord * 0.5;
    const h = Math.sqrt(Math.max(0, radius * radius - (chord * chord) * 0.25));
    const mx = (x1 + x2) * 0.5;
    const my = (y1 + y2) * 0.5;
    // Left normal to chord
    const nx = -dy / chord;
    const ny = dx / chord;
    // Determine center side: if |bulge| <= 1 center is on bulge side, else opposite
    const sign = (bulge > 0 ? 1 : -1) * (Math.abs(bulge) <= 1 ? 1 : -1);
    const cx = mx + sign * nx * h;
    const cy = my + sign * ny * h;
    const a1 = Math.atan2(y1 - cy, x1 - cx);
    const steps = Math.max(4, Math.min(48, Math.ceil(Math.abs(theta) / (Math.PI / 18))));
    for (let s = 1; s <= steps; s++) {
      const a = a1 + theta * (s / steps);
      outPts.push(cx + radius * Math.cos(a), cy + radius * Math.sin(a));
    }
  }

  // Evaluate B-Spline (Cox-de Boor)
  function evaluateBSpline(ctrlPts, degree, knots, weights) {
    const n = ctrlPts.length - 1;
    const p = Math.max(1, Math.min(degree || 3, n));
    if (n < 1) return [];

    let U = knots && knots.length >= n + p + 2 ? knots : null;
    if (!U) {
      // Uniform clamped knot vector fallback
      const m = n + p + 1;
      U = new Array(m + 1);
      for (let i = 0; i <= m; i++) {
        if (i <= p) U[i] = 0;
        else if (i >= m - p) U[i] = 1;
        else U[i] = (i - p) / (m - 2 * p);
      }
    }

    const tMin = U[p];
    const tMax = U[n + 1];
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin) {
      return ctrlPts.map(pt => [pt.x || 0, pt.y || 0]);
    }

    const hasW = weights && weights.length === ctrlPts.length;
    const samples = Math.max(16, Math.min(180, ctrlPts.length * 8));
    const out = [];

    for (let s = 0; s <= samples; s++) {
      let t = tMin + (tMax - tMin) * (s / samples);
      if (s === samples) t = tMax - 1e-10;

      // Find knot span
      let span = p;
      for (let i = p; i <= n; i++) {
        if (t >= U[i] && t < U[i + 1]) { span = i; break; }
      }
      if (s === samples) span = n;

      // De Boor recursion in homogeneous coordinates
      const d = [];
      for (let j = 0; j <= p; j++) {
        const idx = Math.max(0, Math.min(n, span - p + j));
        const cp = ctrlPts[idx];
        const w = hasW && Number.isFinite(weights[idx]) && weights[idx] > 0 ? weights[idx] : 1;
        d.push([(cp.x || 0) * w, (cp.y || 0) * w, w]);
      }

      for (let r = 1; r <= p; r++) {
        for (let j = p; j >= r; j--) {
          const i = span - p + j;
          const denom = U[i + p + 1 - r] - U[i];
          const alpha = Math.abs(denom) > 1e-12 ? (t - U[i]) / denom : 0;
          d[j][0] = (1 - alpha) * d[j - 1][0] + alpha * d[j][0];
          d[j][1] = (1 - alpha) * d[j - 1][1] + alpha * d[j][1];
          d[j][2] = (1 - alpha) * d[j - 1][2] + alpha * d[j][2];
        }
      }

      const wRes = Math.abs(d[p][2]) > 1e-12 ? d[p][2] : 1;
      out.push([d[p][0] / wRes, d[p][1] / wRes]);
    }
    return out;
  }

  function buildSceneSet(db, meta) {
    const header = (db && db.header) || {};
    const insUnitsCode = Number(header.INSUNITS ?? header.$INSUNITS ?? 0) || 0;
    const unitSpec = Aci.getUnitSpec(insUnitsCode);
    const acadVer = String(header.ACADVER || header.$ACADVER || (meta && meta.format) || 'DWG');

    // 1. Build Layer Table
    const layerMap = new Map(); // lowerCaseName -> index
    const layers = [];
    const colorMap = new Map(); // hex -> index
    const colors = [];

    function internColor(hex) {
      const h = (hex || '#ffffff').toLowerCase();
      let idx = colorMap.get(h);
      if (idx === undefined) {
        idx = colors.length;
        colors.push(h);
        colorMap.set(h, idx);
      }
      return idx;
    }

    function ensureLayer(name, raw) {
      const cleanName = (name != null && String(name).trim() !== '') ? String(name).trim() : '0';
      const key = cleanName.toLowerCase();
      let idx = layerMap.get(key);
      if (idx !== undefined) return idx;
      let aci = 7;
      let hex = '#ffffff';
      let visible = true;
      let lineType = 'CONTINUOUS';
      if (raw) {
        const ci = Number(raw.colorIndex);
        if (Number.isFinite(ci) && ci !== 0 && ci !== 256) aci = Math.abs(Math.trunc(ci));
        const tc = raw.color != null && raw.color > 0 ? Aci.trueColorToHex(raw.color) : null;
        hex = tc || Aci.aciToHex(aci);
        if (raw.off === true || raw.frozen === true || ci < 0) visible = false;
        if (raw.lineType) lineType = String(raw.lineType);
      }
      idx = layers.length;
      layers.push({
        id: idx,
        name: cleanName,
        aci,
        hex,
        colorIdx: internColor(hex),
        dash: guessDashCode(lineType),
        visible,
        defaultVisible: visible,
        count: 0
      });
      layerMap.set(key, idx);
      return idx;
    }

    // Default layer 0
    ensureLayer('0', { colorIndex: 7, off: false, frozen: false });
    const rawLayers = (db && db.tables && db.tables.LAYER && db.tables.LAYER.entries) || [];
    for (const rl of rawLayers) {
      const key = String(rl.name || '0').trim().toLowerCase();
      if (layerMap.has(key)) {
        const lObj = layers[layerMap.get(key)];
        const ci = Number(rl.colorIndex);
        if (Number.isFinite(ci) && ci !== 0 && ci !== 256) lObj.aci = Math.abs(Math.trunc(ci));
        const tc = rl.color != null && rl.color > 0 ? Aci.trueColorToHex(rl.color) : null;
        lObj.hex = tc || Aci.aciToHex(lObj.aci);
        lObj.colorIdx = internColor(lObj.hex);
        lObj.dash = guessDashCode(rl.lineType);
        lObj.visible = !(rl.off === true || rl.frozen === true || ci < 0);
        lObj.defaultVisible = lObj.visible;
      } else {
        ensureLayer(rl.name, rl);
      }
    }

    // 2. Index Block Records
    const blockByName = new Map();
    const blockByHandle = new Map();
    const rawBlocks = (db && db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || [];
    for (const blk of rawBlocks) {
      if (!blk) continue;
      if (blk.name) blockByName.set(String(blk.name).toLowerCase(), blk);
      if (blk.handle != null) blockByHandle.set(String(blk.handle).toUpperCase(), blk);
    }

    function resolveEntityStyle(ent, parentLayerIdx, parentColorIdx, parentDash) {
      const rawLayer = ent.layer;
      let layerIdx = ensureLayer(rawLayer || '0');
      // Entities on layer "0" inside an INSERT inherit parent block's layer
      if (parentLayerIdx >= 0 && (!rawLayer || String(rawLayer) === '0')) {
        layerIdx = parentLayerIdx;
      }
      const lObj = layers[layerIdx];

      let colorIdx = lObj.colorIdx;
      const tc = ent.color != null && ent.color > 0 ? Aci.trueColorToHex(ent.color) : null;
      if (tc) {
        colorIdx = internColor(tc);
      } else if (ent.colorIndex != null && Number.isFinite(ent.colorIndex)) {
        const ci = Math.trunc(ent.colorIndex);
        if (ci === 0 && parentColorIdx >= 0) colorIdx = parentColorIdx; // BYBLOCK
        else if (ci > 0 && ci < 256) colorIdx = internColor(Aci.aciToHex(ci));
        // 256 = BYLAYER (already default)
      }

      let dash = lObj.dash;
      if (ent.lineType) {
        const u = String(ent.lineType).toUpperCase();
        if (u === 'BYBLOCK' && parentDash >= 0) dash = parentDash;
        else if (u !== 'BYLAYER') dash = guessDashCode(u);
      }

      return { layerIdx, colorIdx, dash };
    }

    // Build one Layout Scene from an entity array
    function buildLayoutScene(layoutName, entityList, isModelSpace, modelEntitiesForViewports) {
      const segs = new NumBuf(16384);
      const segLayer = new IntBuf(Uint16Array, 4096);
      const segColor = new IntBuf(Uint16Array, 4096);
      const segDash = new IntBuf(Uint8Array, 4096);
      const segWidth = new IntBuf(Float32Array, 4096);
      const circCoords = new NumBuf(4096);
      const circLayer = new IntBuf(Uint16Array, 1024);
      const circColor = new IntBuf(Uint16Array, 1024);
      const circDash = new IntBuf(Uint8Array, 1024);
      const fills = [];
      const texts = [];
      const snapCoords = new NumBuf(8192);
      const snapKind = new IntBuf(Uint8Array, 4096);
      const snapLayer = new IntBuf(Uint16Array, 4096);

      // Track counts only for Model Space (or current layout if no model entities)
      const countLayers = isModelSpace;
      const MAX_SEGS = 2500000;
      const MAX_CIRCLES = 500000;
      const MAX_SNAPS = 400000;
      let totalEntities = 0;

      // Paper-space viewport being filled with model space: everything is cut to its frame
      let clipRect = null;   // { x0, y0, x1, y1 } in output coordinates

      // Liang-Barsky: the part of a segment inside clipRect, or null
      function clipSegment(x1, y1, x2, y2) {
        const c = clipRect;
        const dx = x2 - x1, dy = y2 - y1;
        let t0 = 0, t1 = 1;
        const p = [-dx, dx, -dy, dy];
        const q = [x1 - c.x0, c.x1 - x1, y1 - c.y0, c.y1 - y1];
        for (let i = 0; i < 4; i++) {
          if (Math.abs(p[i]) < 1e-15) { if (q[i] < 0) return null; continue; }
          const r = q[i] / p[i];
          if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
          else { if (r < t0) return null; if (r < t1) t1 = r; }
        }
        return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy];
      }

      // Sutherland-Hodgman against clipRect for one ring of flat [x, y, ...] points
      function clipRing(pts) {
        let poly = [];
        for (let i = 0; i < pts.length; i += 2) poly.push([pts[i], pts[i + 1]]);
        const c = clipRect;
        const edges = [
          (p) => p[0] >= c.x0, (p) => p[0] <= c.x1, (p) => p[1] >= c.y0, (p) => p[1] <= c.y1
        ];
        const cut = [
          (a, b) => { const t = (c.x0 - a[0]) / (b[0] - a[0]); return [c.x0, a[1] + t * (b[1] - a[1])]; },
          (a, b) => { const t = (c.x1 - a[0]) / (b[0] - a[0]); return [c.x1, a[1] + t * (b[1] - a[1])]; },
          (a, b) => { const t = (c.y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), c.y0]; },
          (a, b) => { const t = (c.y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), c.y1]; }
        ];
        for (let e = 0; e < 4 && poly.length; e++) {
          const inside = edges[e], out = [];
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i], b = poly[(i + 1) % poly.length];
            const ia = inside(a), ib = inside(b);
            if (ia) out.push(a);
            if (ia !== ib) out.push(cut[e](a, b));
          }
          poly = out;
        }
        if (poly.length < 3) return null;
        const res = new Float64Array(poly.length * 2);
        poly.forEach((p, i) => { res[i * 2] = p[0]; res[i * 2 + 1] = p[1]; });
        return res;
      }

      function addFill(f) {
        if (!clipRect) { fills.push(f); return; }
        const starts = f.rings ? Array.from(f.rings) : [0];
        const parts = [];
        starts.forEach((st, k) => {
          const en = k + 1 < starts.length ? starts[k + 1] : f.pts.length;
          const r = clipRing(f.pts.subarray(st, en));
          if (r) parts.push(r);
        });
        if (!parts.length) return;
        if (parts.length === 1) { fills.push({ pts: parts[0], layerIdx: f.layerIdx, colorIdx: f.colorIdx, alpha: f.alpha }); return; }
        let total = 0;
        for (const r of parts) total += r.length;
        const pts = new Float64Array(total), rings = new Uint32Array(parts.length);
        let o = 0;
        parts.forEach((r, k) => { rings[k] = o; pts.set(r, o); o += r.length; });
        fills.push({ pts, rings, layerIdx: f.layerIdx, colorIdx: f.colorIdx, alpha: f.alpha });
      }

      function pushSeg(x1, y1, x2, y2, layerIdx, colorIdx, dash, width, addSnap) {
        if (segLayer.len >= MAX_SEGS) return;
        if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
        if (clipRect) {
          const cs = clipSegment(x1, y1, x2, y2);
          if (!cs) return;
          x1 = cs[0]; y1 = cs[1]; x2 = cs[2]; y2 = cs[3];
        }
        segs.push4(x1, y1, x2, y2);
        segLayer.push(layerIdx);
        segColor.push(colorIdx);
        segDash.push(dash);
        segWidth.push(width || 0);
        if (addSnap && snapKind.len + 3 < MAX_SNAPS) {
          snapCoords.push2(x1, y1); snapKind.push(0); snapLayer.push(layerIdx);
          snapCoords.push2(x2, y2); snapKind.push(0); snapLayer.push(layerIdx);
          if (Math.hypot(x2 - x1, y2 - y1) > 1e-6) {
            snapCoords.push2((x1 + x2) * 0.5, (y1 + y2) * 0.5);
            snapKind.push(1);
            snapLayer.push(layerIdx);
          }
        }
      }

      function pushPolylinePts(flatPts, mat, closed, layerIdx, colorIdx, dash, width, snapEndpointsOnly) {
        const n = flatPts.length >> 1;
        if (n < 2) return;
        let px = txX(mat, flatPts[0], flatPts[1]);
        let py = txY(mat, flatPts[0], flatPts[1]);
        const fx = px, fy = py;
        const sc = matScale(mat);
        const w = (width || 0) * sc;
        for (let i = 1; i < n; i++) {
          const nx = txX(mat, flatPts[i * 2], flatPts[i * 2 + 1]);
          const ny = txY(mat, flatPts[i * 2], flatPts[i * 2 + 1]);
          const doSnap = !snapEndpointsOnly || i === 1 || i === n - 1;
          pushSeg(px, py, nx, ny, layerIdx, colorIdx, dash, w, doSnap);
          px = nx; py = ny;
        }
        if (closed && (Math.abs(px - fx) > 1e-9 || Math.abs(py - fy) > 1e-9)) {
          pushSeg(px, py, fx, fy, layerIdx, colorIdx, dash, w, !snapEndpointsOnly);
        }
      }

      function pushArc(cx, cy, r, aStart, aEnd, mat, layerIdx, colorIdx, dash, mirrorX, addCenterSnap) {
        if (!Number.isFinite(r) || r <= 1e-9) return;
        let s = normAngleRad(aStart);
        let e = normAngleRad(aEnd);
        let sweep = e - s;
        while (sweep <= 0) sweep += Math.PI * 2;
        if (sweep > Math.PI * 2 + 1e-5) sweep = Math.PI * 2;
        const steps = Math.max(8, Math.min(64, Math.ceil(sweep / (Math.PI / 24))));
        const pts = [];
        for (let i = 0; i <= steps; i++) {
          const a = s + sweep * (i / steps);
          const lx = cx + r * Math.cos(a);
          const ly = cy + r * Math.sin(a);
          pts.push(mirrorX ? -lx : lx, ly);
        }
        pushPolylinePts(pts, mat, false, layerIdx, colorIdx, dash, 0, true);
        if (addCenterSnap && snapKind.len + 1 < MAX_SNAPS) {
          const tcx = txX(mat, mirrorX ? -cx : cx, cy);
          const tcy = txY(mat, mirrorX ? -cx : cx, cy);
          if (Number.isFinite(tcx) && Number.isFinite(tcy)) {
            snapCoords.push2(tcx, tcy);
            snapKind.push(2);
            snapLayer.push(layerIdx);
          }
        }
      }

      function emitText(rawText, lx, ly, height, rotRad, mat, layerIdx, colorIdx, halign, valign) {
        const clean = Aci.cleanCadText(rawText);
        if (!clean) return;
        const wx = txX(mat, lx, ly);
        const wy = txY(mat, lx, ly);
        if (!Number.isFinite(wx) || !Number.isFinite(wy)) return;
        if (clipRect && (wx < clipRect.x0 || wx > clipRect.x1 || wy < clipRect.y0 || wy > clipRect.y1)) return;
        const sc = matScale(mat);
        const h = Math.max(1e-4, Math.abs(Number(height) || 1) * sc);
        // Combined rotation in CAD CCW radians
        const matRot = Math.atan2(mat[1], mat[0]);
        const rot = (Number(rotRad) || 0) + matRot;
        texts.push({
          x: wx,
          y: wy,
          h,
          rot,
          text: clean,
          layerIdx,
          colorIdx,
          halign: halign || 0,
          valign: valign || 0
        });
      }

      function processEntity(ent, mat, parentLayerIdx, parentColorIdx, parentDash, depth, clipBox) {
        if (!ent || !ent.type) return;
        if (ent.isVisible === false) return;
        if (depth > 10) return;

        const type = String(ent.type).toUpperCase();
        const style = resolveEntityStyle(ent, parentLayerIdx, parentColorIdx, parentDash);
        const { layerIdx, colorIdx, dash } = style;
        totalEntities++;
        if (countLayers) layers[layerIdx].count++;

        const mirrorOCS = ent.extrusionDirection && Number(ent.extrusionDirection.z) < -0.5;

        if (type === 'LINE') {
          const p1 = ent.startPoint, p2 = ent.endPoint;
          if (!p1 || !p2) return;
          pushSeg(
            txX(mat, p1.x || 0, p1.y || 0), txY(mat, p1.x || 0, p1.y || 0),
            txX(mat, p2.x || 0, p2.y || 0), txY(mat, p2.x || 0, p2.y || 0),
            layerIdx, colorIdx, dash, 0, true
          );
        } else if (type === 'LWPOLYLINE' || type === 'POLYLINE2D' || type === 'POLYLINE3D') {
          const verts = ent.vertices;
          if (!verts || verts.length < 2) return;
          // DXF uses bit 1 (0x01) for closed; LibreDWG binary LWPOLYLINE uses bit 512 (0x200)!
          const flagNum = Number(ent.flag) || 0;
          const closed = !!(flagNum & 1) || (type === 'LWPOLYLINE' && !!(flagNum & 512));
          const flat = [];
          const v0x = mirrorOCS ? -(verts[0].x || 0) : (verts[0].x || 0);
          const v0y = verts[0].y || 0;
          flat.push(v0x, v0y);
          const count = closed ? verts.length : verts.length - 1;
          for (let i = 0; i < count; i++) {
            const a = verts[i];
            const b = verts[(i + 1) % verts.length];
            const ax = mirrorOCS ? -(a.x || 0) : (a.x || 0);
            const ay = a.y || 0;
            const bx = mirrorOCS ? -(b.x || 0) : (b.x || 0);
            const by = b.y || 0;
            const bulge = Number(a.bulge) || 0;
            if (Math.abs(bulge) > 1e-6) {
              tessellateBulge(ax, ay, bx, by, mirrorOCS ? -bulge : bulge, flat);
            } else {
              flat.push(bx, by);
            }
          }
          const w = Number(ent.constantWidth || ent.startWidth || (verts[0] && verts[0].startWidth) || 0);
          pushPolylinePts(flat, mat, false, layerIdx, colorIdx, dash, w, flat.length > 60);
        } else if (type === 'CIRCLE') {
          const c = ent.center;
          const r = Number(ent.radius) || 0;
          if (!c || !Number.isFinite(r) || r <= 1e-9) return;
          const sx = Math.hypot(mat[0], mat[1]);
          const sy = Math.hypot(mat[2], mat[3]);
          // Native fast circle storage when scale is uniform (avoids exploding 25k circles into 1.2M segments!)
          if (Math.abs(sx - sy) <= Math.max(sx, sy) * 0.01 && circLayer.len < MAX_CIRCLES) {
            const lx = mirrorOCS ? -(c.x || 0) : (c.x || 0);
            const ly = c.y || 0;
            const tcx = txX(mat, lx, ly);
            const tcy = txY(mat, lx, ly);
            const tr = r * ((sx + sy) * 0.5 || 1);
            if (Number.isFinite(tcx) && Number.isFinite(tcy) && Number.isFinite(tr) && tr > 1e-9) {
              if (clipRect && !(tcx - tr >= clipRect.x0 && tcx + tr <= clipRect.x1 && tcy - tr >= clipRect.y0 && tcy + tr <= clipRect.y1)) {
                // Not wholly inside the viewport: draw it as segments, which are clipped
                if (tcx + tr >= clipRect.x0 && tcx - tr <= clipRect.x1 && tcy + tr >= clipRect.y0 && tcy - tr <= clipRect.y1) {
                  pushArc(c.x || 0, c.y || 0, r, 0, Math.PI * 2, mat, layerIdx, colorIdx, dash, mirrorOCS, false);
                }
                return;
              }
              circCoords.push3(tcx, tcy, tr);
              circLayer.push(layerIdx);
              circColor.push(colorIdx);
              circDash.push(dash);
              if (snapKind.len + 1 < MAX_SNAPS) {
                snapCoords.push2(tcx, tcy);
                snapKind.push(2);
                snapLayer.push(layerIdx);
              }
            }
          } else {
            pushArc(c.x || 0, c.y || 0, r, 0, Math.PI * 2, mat, layerIdx, colorIdx, dash, mirrorOCS, true);
          }
        } else if (type === 'ARC') {
          const c = ent.center;
          if (!c) return;
          pushArc(c.x || 0, c.y || 0, Number(ent.radius) || 0, ent.startAngle || 0, ent.endAngle || 0, mat, layerIdx, colorIdx, dash, mirrorOCS, true);
        } else if (type === 'ELLIPSE') {
          const c = ent.center, maj = ent.majorAxisEndPoint;
          if (!c || !maj) return;
          const mx = maj.x || 0, my = maj.y || 0;
          const aLen = Math.hypot(mx, my);
          if (aLen < 1e-9) return;
          const ratio = Number(ent.axisRatio) || 1;
          const minX = -my * ratio, minY = mx * ratio;
          let s = Number(ent.startAngle) || 0;
          let e = Number(ent.endAngle);
          if (!Number.isFinite(e)) e = Math.PI * 2;
          let sweep = e - s;
          if (sweep <= 0) sweep += Math.PI * 2;
          const steps = Math.max(12, Math.min(64, Math.ceil(sweep / (Math.PI / 20))));
          const pts = [];
          for (let i = 0; i <= steps; i++) {
            const t = s + sweep * (i / steps);
            const ct = Math.cos(t), st = Math.sin(t);
            pts.push((c.x || 0) + mx * ct + minX * st, (c.y || 0) + my * ct + minY * st);
          }
          pushPolylinePts(pts, mat, false, layerIdx, colorIdx, dash, 0, true);
        } else if (type === 'SPLINE') {
          let sampled = [];
          if (ent.controlPoints && ent.controlPoints.length >= 2) {
            sampled = evaluateBSpline(ent.controlPoints, ent.degree || 3, ent.knots, ent.weights);
          } else if (ent.fitPoints && ent.fitPoints.length >= 2) {
            sampled = ent.fitPoints.map(pt => [pt.x || 0, pt.y || 0]);
          }
          if (sampled.length >= 2) {
            const flat = [];
            for (const pt of sampled) flat.push(pt[0], pt[1]);
            pushPolylinePts(flat, mat, !!(Number(ent.flag) & 1), layerIdx, colorIdx, dash, 0, true);
          }
        } else if (type === 'SOLID' || type === '3DFACE' || type === 'TRACE') {
          const c1 = ent.corner1, c2 = ent.corner2, c3 = ent.corner3, c4 = ent.corner4;
          if (!c1 || !c2 || !c3) return;
          // AutoCAD SOLID uses bowtie ordering 1 -> 2 -> 4 -> 3!
          const ring = (type === 'SOLID' || type === 'TRACE') && c4
            ? [c1, c2, c4, c3]
            : (c4 ? [c1, c2, c3, c4] : [c1, c2, c3]);
          const pts = new Float64Array(ring.length * 2);
          for (let i = 0; i < ring.length; i++) {
            pts[i * 2] = txX(mat, ring[i].x || 0, ring[i].y || 0);
            pts[i * 2 + 1] = txY(mat, ring[i].x || 0, ring[i].y || 0);
          }
          if (type === '3DFACE') {
            pushPolylinePts(Array.from(pts), ID_MAT, true, layerIdx, colorIdx, dash, 0, true);
          } else {
            addFill({ pts, layerIdx, colorIdx, alpha: 0.92 });
          }
        } else if (type === 'HATCH') {
          const paths = ent.boundaryPaths || [];
          const isSolid = Number(ent.solidFill) === 1;
          // All rings of a solid hatch become ONE fill drawn even-odd, so islands stay holes
          const ringPts = [];
          for (const bp of paths) {
            const flat = [];
            if (bp.vertices && bp.vertices.length >= 2) {
              const vs = bp.vertices;
              flat.push(vs[0].x || 0, vs[0].y || 0);
              const cnt = bp.isClosed !== false ? vs.length : vs.length - 1;
              for (let i = 0; i < cnt; i++) {
                const a = vs[i], b = vs[(i + 1) % vs.length];
                const blg = Number(a.bulge) || 0;
                if (Math.abs(blg) > 1e-6) tessellateBulge(a.x || 0, a.y || 0, b.x || 0, b.y || 0, blg, flat);
                else flat.push(b.x || 0, b.y || 0);
              }
            } else if (bp.edges && bp.edges.length > 0) {
              for (const ed of bp.edges) {
                if (ed.type === 1 && ed.start && ed.end) {
                  if (flat.length === 0) flat.push(ed.start.x || 0, ed.start.y || 0);
                  flat.push(ed.end.x || 0, ed.end.y || 0);
                } else if (ed.type === 2 && ed.center && ed.radius > 0) {
                  let a1 = ed.startAngle || 0, a2 = ed.endAngle || 0;
                  let sw = ed.isCCW === false ? (a1 - a2) : (a2 - a1);
                  while (sw <= 0) sw += Math.PI * 2;
                  const dir = ed.isCCW === false ? -1 : 1;
                  const st = Math.max(6, Math.min(32, Math.ceil(sw / (Math.PI / 16))));
                  for (let i = 0; i <= st; i++) {
                    const ang = a1 + dir * sw * (i / st);
                    flat.push((ed.center.x || 0) + ed.radius * Math.cos(ang), (ed.center.y || 0) + ed.radius * Math.sin(ang));
                  }
                }
                else if (ed.type === 3 && ed.center && (ed.majorAxis || ed.end)) {
                  // Elliptic arc: P = C + cos(t) * Major + sin(t) * Minor (Minor = ratio * Major turned 90 deg)
                  // (DXF reader: majorAxis / axisRatio; LibreDWG: end / lengthOfMinorAxis = the same ratio)
                  const maj = ed.majorAxis || ed.end;
                  const mx = maj.x || 0, my = maj.y || 0;
                  const ratio = Number(ed.axisRatio != null ? ed.axisRatio : ed.lengthOfMinorAxis) || 1;
                  const nx = -my * ratio, ny = mx * ratio;
                  let a1 = ed.startAngle || 0, a2 = ed.endAngle != null ? ed.endAngle : Math.PI * 2;
                  let sw = ed.isCCW === false ? (a1 - a2) : (a2 - a1);
                  while (sw <= 0) sw += Math.PI * 2;
                  const dir = ed.isCCW === false ? -1 : 1;
                  const st = Math.max(8, Math.min(48, Math.ceil(sw / (Math.PI / 20))));
                  for (let i = 0; i <= st; i++) {
                    const t = a1 + dir * sw * (i / st);
                    const ct = Math.cos(t), stt = Math.sin(t);
                    flat.push((ed.center.x || 0) + ct * mx + stt * nx, (ed.center.y || 0) + ct * my + stt * ny);
                  }
                } else if (ed.type === 4) {
                  // Spline: fit points lie on the curve; otherwise the control polygon is a close outline
                  const fitPts = ed.fit || ed.fitDatum, ctrlPts = ed.ctrl || ed.controlPoints;
                  const pts = (fitPts && fitPts.length >= 2) ? fitPts : (ctrlPts || []);
                  for (const p of pts) flat.push(p.x || 0, p.y || 0);
                }
              }
            }
            if (flat.length >= 6) {
              if (isSolid) {
                const pts = new Float64Array(flat.length);
                for (let i = 0; i < flat.length; i += 2) {
                  pts[i] = txX(mat, flat[i], flat[i + 1]);
                  pts[i + 1] = txY(mat, flat[i], flat[i + 1]);
                }
                ringPts.push(pts);
              } else {
                pushPolylinePts(flat, mat, true, layerIdx, colorIdx, dash, 0, true);
              }
            }
          }
          if (ringPts.length === 1) {
            addFill({ pts: ringPts[0], layerIdx, colorIdx, alpha: 0.42 });
          } else if (ringPts.length > 1) {
            let total = 0;
            for (const r of ringPts) total += r.length;
            const pts = new Float64Array(total);
            const rings = new Uint32Array(ringPts.length);   // start index of each ring in pts
            let o = 0;
            ringPts.forEach((r, k) => { rings[k] = o; pts.set(r, o); o += r.length; });
            addFill({ pts, rings, layerIdx, colorIdx, alpha: 0.42 });
          }
        } else if (type === 'LEADER') {
          const vs = ent.vertices;
          if (vs && vs.length >= 2) {
            const flat = [];
            for (const v of vs) flat.push(v.x || 0, v.y || 0);
            pushPolylinePts(flat, mat, false, layerIdx, colorIdx, dash, 0, true);
          }
        } else if (type === 'MLINE') {
          const vs = ent.vertices;
          if (vs && vs.length >= 2) {
            const flat = [];
            for (const v of vs) {
              const p = v.vertex || v;
              flat.push(p.x || 0, p.y || 0);
            }
            pushPolylinePts(flat, mat, false, layerIdx, colorIdx, dash, 0, true);
          }
        } else if (type === 'POINT') {
          const p = ent.position || ent.point;
          if (p) {
            const wx = txX(mat, p.x || 0, p.y || 0);
            const wy = txY(mat, p.x || 0, p.y || 0);
            if (snapKind.len + 1 < MAX_SNAPS && Number.isFinite(wx) && Number.isFinite(wy)) {
              snapCoords.push2(wx, wy);
              snapKind.push(0);
              snapLayer.push(layerIdx);
            }
          }
        } else if (type === 'TEXT' || type === 'ATTRIB') {
          // Skip invisible ATTRIB (flag bit 1)
          if (type === 'ATTRIB' && (Number(ent.flags) & 1)) return;
          const halign = Number(ent.halign) || 0;
          const valign = Number(ent.valign) || 0;
          const useEnd = (halign !== 0 || valign !== 0) && ent.endPoint &&
            Number.isFinite(ent.endPoint.x) && Number.isFinite(ent.endPoint.y) &&
            !(ent.endPoint.x === 0 && ent.endPoint.y === 0 && ent.startPoint && (ent.startPoint.x !== 0 || ent.startPoint.y !== 0));
          const pt = useEnd ? ent.endPoint : (ent.startPoint || ent.insertionPoint);
          if (!pt) return;
          const lx = mirrorOCS ? -(pt.x || 0) : (pt.x || 0);
          emitText(ent.text, lx, pt.y || 0, ent.textHeight || 2.5, ent.rotation || 0, mat, layerIdx, colorIdx, halign, valign);
        } else if (type === 'MTEXT') {
          const pt = ent.insertionPoint;
          if (!pt) return;
          let rot = Number(ent.rotation) || 0;
          if (!rot && ent.direction && (ent.direction.x || ent.direction.y)) {
            rot = Math.atan2(ent.direction.y || 0, ent.direction.x || 0);
          }
          const att = Number(ent.attachmentPoint) || 1;
          const halign = (att - 1) % 3; // 0=Left, 1=Center, 2=Right
          const valign = att <= 3 ? 3 : (att <= 6 ? 2 : 1); // 3=Top, 2=Mid, 1=Bot
          emitText(ent.text, pt.x || 0, pt.y || 0, ent.textHeight || 2.5, rot, mat, layerIdx, colorIdx, halign, valign);
        } else if (type === 'INSERT') {
          const blk = ent.name ? blockByName.get(String(ent.name).toLowerCase()) : null;
          if (blk && blk.entities && blk.entities.length > 0) {
            const ip = ent.insertionPoint || { x: 0, y: 0 };
            const bp = blk.basePoint || { x: 0, y: 0 };
            const sx = Number.isFinite(ent.xScale) && ent.xScale !== 0 ? ent.xScale : 1;
            const sy = Number.isFinite(ent.yScale) && ent.yScale !== 0 ? ent.yScale : 1;
            const rot = Number(ent.rotation) || 0;
            const cr = Math.cos(rot), sr = Math.sin(rot);
            const cols = Math.max(1, Math.min(40, Math.trunc(Number(ent.columnCount) || 1)));
            const rows = Math.max(1, Math.min(40, Math.trunc(Number(ent.rowCount) || 1)));
            const cSp = Number(ent.columnSpacing) || 0;
            const rSp = Number(ent.rowSpacing) || 0;
            const mx = mirrorOCS ? -1 : 1;

            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                const ox = c * cSp;
                const oy = r * rSp;
                const tx = (ip.x || 0) * mx + ox * cr - oy * sr;
                const ty = (ip.y || 0) + ox * sr + oy * cr;
                // M = T(tx, ty) * R(rot) * S(sx, sy) * T(-bp.x, -bp.y)
                const mLocal = [
                  cr * sx * mx, sr * sx,
                  -sr * sy * mx, cr * sy,
                  tx - (cr * sx * mx * (bp.x || 0) - sr * sy * mx * (bp.y || 0)),
                  ty - (sr * sx * (bp.x || 0) + cr * sy * (bp.y || 0))
                ];
                const childMat = mulMat(mat, mLocal);
                for (const child of blk.entities) {
                  // Skip non-constant ATTDEF inside blocks (ATTRIB on INSERT provides real values)
                  if (child && String(child.type).toUpperCase() === 'ATTDEF') {
                    if (!(Number(child.flags) & 2)) continue;
                  }
                  processEntity(child, childMat, layerIdx, colorIdx, dash, depth + 1, clipBox);
                }
              }
            }
          }
          // Emit INSERT's own ATTRIB values (already in WCS/parent space)
          if (ent.attribs && ent.attribs.length > 0) {
            for (const att of ent.attribs) {
              processEntity(att, mat, layerIdx, colorIdx, dash, depth + 1, clipBox);
            }
          }
        } else if (type === 'DIMENSION') {
          const blk = ent.name ? blockByName.get(String(ent.name).toLowerCase()) : null;
          if (blk && blk.entities && blk.entities.length > 0) {
            for (const child of blk.entities) {
              processEntity(child, mat, layerIdx, colorIdx, dash, depth + 1, clipBox);
            }
          } else {
            // Clean fallback if anonymous dimension block missing
            const p1 = ent.subDefinitionPoint1, p2 = ent.subDefinitionPoint2;
            if (p1 && p2) {
              pushSeg(txX(mat, p1.x || 0, p1.y || 0), txY(mat, p1.x || 0, p1.y || 0),
                txX(mat, p2.x || 0, p2.y || 0), txY(mat, p2.x || 0, p2.y || 0),
                layerIdx, colorIdx, dash, 0, false);
            }
            const tp = ent.textPoint;
            const lbl = (ent.text && ent.text !== '<>') ? ent.text :
              (Number.isFinite(ent.measurement) ? ent.measurement.toFixed(2) : '');
            if (tp && lbl) emitText(lbl, tp.x || 0, tp.y || 0, 2.5, ent.textRotation || 0, mat, layerIdx, colorIdx, 1, 2);
          }
        } else if (type === 'VIEWPORT' && !isModelSpace && modelEntitiesForViewports && modelEntitiesForViewports.length > 0) {
          // Paper Space Viewport: skip viewportId === 1 (overall paper border viewport) or off viewports
          if (Number(ent.viewportId) === 1 || Number(ent.status) <= 0) return;
          const vw = Number(ent.width) || 0;
          const vh = Number(ent.height) || 0;
          const viewH = Number(ent.viewHeight) || 0;
          if (vw <= 0 || vh <= 0 || viewH <= 0) return;
          const vc = ent.viewportCenter || { x: 0, y: 0 };
          const dc = ent.displayCenter || { x: 0, y: 0 };
          // Draw subtle viewport frame
          const x0 = vc.x - vw * 0.5, x1 = vc.x + vw * 0.5;
          const y0 = vc.y - vh * 0.5, y1 = vc.y + vh * 0.5;
          pushPolylinePts([x0, y0, x1, y0, x1, y1, x0, y1], mat, true, layerIdx, colorIdx, dash, 0, false);
          // Project model space into this viewport (if reasonable entity count)
          if (modelEntitiesForViewports.length <= 25000) {
            const sc = vh / viewH;
            const tw = Number(ent.viewTwistAngle) || 0;
            const ct = Math.cos(tw), st = Math.sin(tw);
            const vpMat = [
              sc * ct, sc * st,
              -sc * st, sc * ct,
              vc.x - sc * (ct * (dc.x || 0) - st * (dc.y || 0)),
              vc.y - sc * (st * (dc.x || 0) + ct * (dc.y || 0))
            ];
            const comb = mulMat(mat, vpMat);
            const cx = [txX(mat, x0, y0), txX(mat, x1, y0), txX(mat, x1, y1), txX(mat, x0, y1)];
            const cy = [txY(mat, x0, y0), txY(mat, x1, y0), txY(mat, x1, y1), txY(mat, x0, y1)];
            const prevClip = clipRect;
            clipRect = { x0: Math.min(...cx), y0: Math.min(...cy), x1: Math.max(...cx), y1: Math.max(...cy) };
            try {
              for (const me of modelEntitiesForViewports) {
                processEntity(me, comb, -1, -1, -1, depth + 1, null);
              }
            } finally {
              clipRect = prevClip;
            }
          }
        }
      }

      for (const ent of entityList) {
        processEntity(ent, ID_MAT, -1, -1, -1, 0, null);
      }

      const segCoords = segs.toTyped();
      const segCount = segLayer.len;
      const circCoordsTyped = circCoords.toTyped();
      const circCount = circLayer.len;

      // Compute both exact full bounds and outlier-resistant view bounds (P1..P99)
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const xs = [];
      const ys = [];
      const sampleStep = Math.max(1, Math.floor(segCount / 4000));
      for (let i = 0; i < segCount; i++) {
        const j = i * 4;
        const x1 = segCoords[j], y1 = segCoords[j + 1], x2 = segCoords[j + 2], y2 = segCoords[j + 3];
        if (x1 < minX) minX = x1; if (x1 > maxX) maxX = x1;
        if (x2 < minX) minX = x2; if (x2 > maxX) maxX = x2;
        if (y1 < minY) minY = y1; if (y1 > maxY) maxY = y1;
        if (y2 < minY) minY = y2; if (y2 > maxY) maxY = y2;
        if (i % sampleStep === 0) { xs.push(x1, x2); ys.push(y1, y2); }
      }
      const circStep = Math.max(1, Math.floor(circCount / 2000));
      for (let i = 0; i < circCount; i++) {
        const j = i * 3;
        const cx = circCoordsTyped[j], cy = circCoordsTyped[j + 1], r = circCoordsTyped[j + 2];
        if (cx - r < minX) minX = cx - r; if (cx + r > maxX) maxX = cx + r;
        if (cy - r < minY) minY = cy - r; if (cy + r > maxY) maxY = cy + r;
        if (i % circStep === 0) { xs.push(cx); ys.push(cy); }
      }
      for (const f of fills) {
        for (let i = 0; i < f.pts.length; i += 2) {
          const x = f.pts[i], y = f.pts[i + 1];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      for (const t of texts) {
        if (t.x < minX) minX = t.x; if (t.x > maxX) maxX = t.x;
        if (t.y < minY) minY = t.y; if (t.y > maxY) maxY = t.y;
      }

      if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 100; maxY = 100; }
      if (maxX - minX < 1e-6) { minX -= 5; maxX += 5; }
      if (maxY - minY < 1e-6) { minY -= 5; maxY += 5; }

      const fullBounds = { minX, minY, maxX, maxY };
      let viewBounds = fullBounds;

      // Lines + circles alone (no hatch fills / texts): one stray hatch far away (seen: a 201-point
      // fill 29 km below a 12 km drawing) must not shrink the whole drawing on Fit.
      let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
      for (let i = 0; i < segCount * 4; i += 4) {
        const ax = segCoords[i], ay = segCoords[i + 1], bx = segCoords[i + 2], by = segCoords[i + 3];
        if (ax < gx0) gx0 = ax; if (ax > gx1) gx1 = ax; if (bx < gx0) gx0 = bx; if (bx > gx1) gx1 = bx;
        if (ay < gy0) gy0 = ay; if (ay > gy1) gy1 = ay; if (by < gy0) gy0 = by; if (by > gy1) gy1 = by;
      }
      for (let i = 0; i < circCount * 3; i += 3) {
        const cx = circCoordsTyped[i], cy = circCoordsTyped[i + 1], r = circCoordsTyped[i + 2];
        if (cx - r < gx0) gx0 = cx - r; if (cx + r > gx1) gx1 = cx + r;
        if (cy - r < gy0) gy0 = cy - r; if (cy + r > gy1) gy1 = cy + r;
      }
      if (Number.isFinite(gx0) && gx1 - gx0 > 1e-6 && gy1 - gy0 > 1e-6) {
        const gw = gx1 - gx0, gh = gy1 - gy0;
        // Fills / texts may reach a little beyond the lines (title blocks, labels); far beyond = ignore for Fit
        if ((maxX - minX) > gw * 1.3 || (maxY - minY) > gh * 1.3) {
          viewBounds = { minX: gx0 - gw * 0.02, minY: gy0 - gh * 0.02, maxX: gx1 + gw * 0.02, maxY: gy1 + gh * 0.02 };
        }
      }

      if (xs.length >= 40) {
        xs.sort((a, b) => a - b);
        ys.sort((a, b) => a - b);
        const pLo = Math.floor(xs.length * 0.005);
        const pHi = Math.min(xs.length - 1, Math.ceil(xs.length * 0.995));
        const rx0 = xs[pLo], rx1 = xs[pHi], ry0 = ys[pLo], ry1 = ys[pHi];
        const fullW = viewBounds.maxX - viewBounds.minX, fullH = viewBounds.maxY - viewBounds.minY;
        const robW = rx1 - rx0, robH = ry1 - ry0;
        // Only trim stray origin/far-away garbage if robust bbox is meaningfully tighter (>5x) and valid
        if (robW > 1e-4 && robH > 1e-4 && (fullW > robW * 5 || fullH > robH * 5)) {
          const padX = robW * 0.04, padY = robH * 0.04;
          viewBounds = { minX: rx0 - padX, minY: ry0 - padY, maxX: rx1 + padX, maxY: ry1 + padY };
        }
      }

      return {
        name: layoutName,
        isModelSpace,
        entityCount: totalEntities,
        segCount,
        segCoords,
        segLayer: segLayer.toTyped(),
        segColor: segColor.toTyped(),
        segDash: segDash.toTyped(),
        segWidth: segWidth.toTyped(),
        circCount,
        circCoords: circCoordsTyped,
        circLayer: circLayer.toTyped(),
        circColor: circColor.toTyped(),
        circDash: circDash.toTyped(),
        fills,
        texts,
        snapCoords: snapCoords.toTyped(),
        snapKind: snapKind.toTyped(),
        snapLayer: snapLayer.toTyped(),
        fullBounds,
        viewBounds
      };
    }

    // 3. Build Model Space + All Paper Space Layouts
    const layouts = [];
    const modelEnts = (db && db.entities) || [];
    layouts.push(buildLayoutScene('Model', modelEnts, true, null));

    const rawLayouts = (db && db.objects && db.objects.LAYOUT) || [];
    const sortedLayouts = [...rawLayouts].sort((a, b) => (a.tabOrder || 0) - (b.tabOrder || 0));
    const seenPaperHandles = new Set();

    for (const lo of sortedLayouts) {
      if (!lo) continue;
      const lname = String(lo.layoutName || '').trim();
      if (!lname || lname.toLowerCase() === 'model') continue;
      const psHandle = lo.paperSpaceTableId ? String(lo.paperSpaceTableId).toUpperCase() : '';
      if (!psHandle || seenPaperHandles.has(psHandle)) continue;
      const blk = blockByHandle.get(psHandle);
      if (blk && blk.entities && blk.entities.length > 0) {
        seenPaperHandles.add(psHandle);
        layouts.push(buildLayoutScene(lname, blk.entities, false, modelEnts));
      }
    }

    // Fallback: if *Paper_Space block has entities but objects.LAYOUT was missing
    if (layouts.length === 1) {
      const psBlk = blockByName.get('*paper_space');
      if (psBlk && psBlk.entities && psBlk.entities.length > 0) {
        layouts.push(buildLayoutScene('Layout1', psBlk.entities, false, modelEnts));
      }
    }

    // Sort layers: layer "0" first, then by descending entity count / alphabetical
    layers.sort((a, b) => {
      if (a.name === '0') return -1;
      if (b.name === '0') return 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
    // Remap layer indices? No! Keep layers in original id order for O(1) array lookup `layerVis[layerIdx]`,
    // and just return `layerOrder` array of ids for UI display!
    const layerOrder = layers.map(l => l.id);
    layers.sort((a, b) => a.id - b.id);

    return {
      meta: {
        fileName: (meta && meta.fileName) || 'Drawing.dwg',
        format: (meta && meta.format) || 'DWG',
        acadVersion: acadVer,
        insUnitsCode,
        unitKey: unitSpec.key,
        unitLabel: unitSpec.label,
        unitToMeters: unitSpec.toMeters,
        totalLayers: layers.length,
        totalBlocks: rawBlocks.length
      },
      colors,
      layers,
      layerOrder,
      layouts
    };
  }

  // Build O(1) uniform spatial grid index for a Layout Scene (runs fast on main thread or worker)
  function buildSpatialIndex(layout) {
    // Grid over the main drawing area (view bounds + 10 %), not the full bounds: one stray object far
    // away would squeeze the whole drawing into a few cells. Things outside land in the edge cells.
    const fb = layout.fullBounds;
    const vb = layout.viewBounds || fb;
    const padX = (vb.maxX - vb.minX) * 0.1, padY = (vb.maxY - vb.minY) * 0.1;
    const b = {
      minX: Math.max(fb.minX, vb.minX - padX), maxX: Math.min(fb.maxX, vb.maxX + padX),
      minY: Math.max(fb.minY, vb.minY - padY), maxY: Math.min(fb.maxY, vb.maxY + padY)
    };
    const minX = b.minX, minY = b.minY;
    const spanX = Math.max(1e-6, b.maxX - minX);
    const spanY = Math.max(1e-6, b.maxY - minY);
    const N = 96; // 96x96 = 9,216 cells — super fast & compact
    const invX = N / spanX;
    const invY = N / spanY;

    const segBuckets = new Array(N * N);
    const segCoords = layout.segCoords;
    const segCount = layout.segCount;
    for (let i = 0; i < segCount; i++) {
      const j = i * 4;
      const x1 = segCoords[j], y1 = segCoords[j + 1], x2 = segCoords[j + 2], y2 = segCoords[j + 3];
      let c0 = Math.floor((Math.min(x1, x2) - minX) * invX);
      let c1 = Math.floor((Math.max(x1, x2) - minX) * invX);
      let r0 = Math.floor((Math.min(y1, y2) - minY) * invY);
      let r1 = Math.floor((Math.max(y1, y2) - minY) * invY);
      c0 = Math.max(0, Math.min(N - 1, c0));
      c1 = Math.max(0, Math.min(N - 1, c1));
      r0 = Math.max(0, Math.min(N - 1, r0));
      r1 = Math.max(0, Math.min(N - 1, r1));
      // If a huge spanning line covers > 30% of grid, clamp insertion to perimeter/coarse or all touched cells
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > 400) {
        // Put in global largeSegs list
        if (!layout._largeSegs) layout._largeSegs = [];
        layout._largeSegs.push(i);
        continue;
      }
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * N;
        for (let c = c0; c <= c1; c++) {
          const cell = rowOff + c;
          let arr = segBuckets[cell];
          if (!arr) segBuckets[cell] = arr = [];
          arr.push(i);
        }
      }
    }

    const circBuckets = new Array(N * N);
    const largeCircs = [];
    const cc = layout.circCoords;
    const circCount = layout.circCount || 0;
    for (let i = 0; i < circCount; i++) {
      const j = i * 3;
      const cx = cc[j], cy = cc[j + 1], r = cc[j + 2];
      const c0 = Math.max(0, Math.min(N - 1, Math.floor((cx - r - minX) * invX)));
      const c1 = Math.max(0, Math.min(N - 1, Math.floor((cx + r - minX) * invX)));
      const r0 = Math.max(0, Math.min(N - 1, Math.floor((cy - r - minY) * invY)));
      const r1 = Math.max(0, Math.min(N - 1, Math.floor((cy + r - minY) * invY)));
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > 256) {
        largeCircs.push(i);
        continue;
      }
      for (let rr = r0; rr <= r1; rr++) {
        const rowOff = rr * N;
        for (let cc2 = c0; cc2 <= c1; cc2++) {
          const cell = rowOff + cc2;
          let arr = circBuckets[cell];
          if (!arr) circBuckets[cell] = arr = [];
          arr.push(i);
        }
      }
    }

    const textBuckets = new Array(N * N);
    const texts = layout.texts || [];
    for (let i = 0; i < texts.length; i++) {
      const tx = texts[i];
      const c = Math.max(0, Math.min(N - 1, Math.floor((tx.x - minX) * invX)));
      const r = Math.max(0, Math.min(N - 1, Math.floor((tx.y - minY) * invY)));
      const cell = r * N + c;
      let arr = textBuckets[cell];
      if (!arr) textBuckets[cell] = arr = [];
      arr.push(i);
    }

    const snapBuckets = new Array(N * N);
    const sc = layout.snapCoords;
    const snapCount = layout.snapKind.length;
    for (let i = 0; i < snapCount; i++) {
      const x = sc[i * 2], y = sc[i * 2 + 1];
      const c = Math.max(0, Math.min(N - 1, Math.floor((x - minX) * invX)));
      const r = Math.max(0, Math.min(N - 1, Math.floor((y - minY) * invY)));
      const cell = r * N + c;
      let arr = snapBuckets[cell];
      if (!arr) snapBuckets[cell] = arr = [];
      arr.push(i);
    }

    layout.grid = {
      N, minX, minY, invX, invY,
      segBuckets, circBuckets, largeCircs, textBuckets, snapBuckets,
      largeSegs: layout._largeSegs || []
    };
    return layout.grid;
  }

  const CadGeometry = {
    buildSceneSet,
    buildSpatialIndex,
    tessellateBulge,
    evaluateBSpline
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CadGeometry;
  root.CadGeometry = CadGeometry;
})(typeof globalThis !== 'undefined' ? globalThis : self);
