/* FastPlanDWG — Fast Zero-Dependency ASCII DXF Parser
 * Produces a DwgDatabase-compatible object matching LibreDWG's convert() schema.
 * License: GPL-3.0-or-later
 */
(function (root) {
  'use strict';

  function parseDxfString(text) {
    const lines = text.split(/\r?\n/);
    const total = lines.length;
    let idx = 0;

    function nextPair() {
      while (idx + 1 < total) {
        const rawCode = lines[idx].trim();
        const val = lines[idx + 1];
        idx += 2;
        if (rawCode === '') continue;
        const code = parseInt(rawCode, 10);
        if (Number.isNaN(code)) continue;
        return { code, val: val != null ? val.trim() : '', raw: val != null ? val : '' };
      }
      return null;
    }

    const db = {
      header: { ACADVER: 'DXF', INSUNITS: 0 },
      tables: {
        LAYER: { entries: [] },
        BLOCK_RECORD: { entries: [] }
      },
      objects: {
        LAYOUT: []
      },
      entities: []
    };

    const blockMap = new Map();

    function parseEntity(type, firstPair) {
      const e = {
        type,
        layer: '0',
        colorIndex: 256,
        lineType: 'BYLAYER',
        isInPaperSpace: false
      };

      // Type-specific containers
      if (type === 'LWPOLYLINE') {
        e.flag = 0;
        e.vertices = [];
      } else if (type === 'SPLINE') {
        e.flag = 0;
        e.degree = 3;
        e.knots = [];
        e.controlPoints = [];
        e.fitPoints = [];
        e.weights = [];
      } else if (type === 'LEADER') {
        e.vertices = [];
      } else if (type === 'HATCH') {
        e.solidFill = 0;
        e.boundaryPaths = [];
      } else if (type === 'MTEXT') {
        e._chunks = [];
      }

      let curVertex = null;
      let curCtrl = null;
      let curFit = null;
      let curLeaderPt = null;
      // Simple HATCH polyline boundary state
      let inHatchPaths = false;
      let hatchPoly = null;
      let hatchVert = null;
      let hatchEdgeMode = false;
      let hatchEdges = null;
      let curEdge = null;
      let curEdgeType = 0;

      let p = firstPair;
      while (p && p.code !== 0) {
        const c = p.code;
        const v = p.val;
        const num = (c >= 10 && c <= 59) || (c >= 140 && c <= 149) || (c >= 210 && c <= 239) ? parseFloat(v) : 0;

        // Common entity codes
        if (c === 8) e.layer = v || '0';
        else if (c === 6) e.lineType = v;
        else if (c === 62) e.colorIndex = parseInt(v, 10);
        else if (c === 420) e.color = parseInt(v, 10);
        else if (c === 67) e.isInPaperSpace = parseInt(v, 10) === 1;
        else if (c === 60) e.isVisible = parseInt(v, 10) === 0;
        else if (c === 210) { e.extrusionDirection = e.extrusionDirection || { x: 0, y: 0, z: 1 }; e.extrusionDirection.x = num; }
        else if (c === 220) { e.extrusionDirection = e.extrusionDirection || { x: 0, y: 0, z: 1 }; e.extrusionDirection.y = num; }
        else if (c === 230) { e.extrusionDirection = e.extrusionDirection || { x: 0, y: 0, z: 1 }; e.extrusionDirection.z = num; }
        else if (type === 'LINE') {
          if (c === 10) { e.startPoint = e.startPoint || { x: 0, y: 0, z: 0 }; e.startPoint.x = num; }
          else if (c === 20) { e.startPoint = e.startPoint || { x: 0, y: 0, z: 0 }; e.startPoint.y = num; }
          else if (c === 30) { e.startPoint = e.startPoint || { x: 0, y: 0, z: 0 }; e.startPoint.z = num; }
          else if (c === 11) { e.endPoint = e.endPoint || { x: 0, y: 0, z: 0 }; e.endPoint.x = num; }
          else if (c === 21) { e.endPoint = e.endPoint || { x: 0, y: 0, z: 0 }; e.endPoint.y = num; }
          else if (c === 31) { e.endPoint = e.endPoint || { x: 0, y: 0, z: 0 }; e.endPoint.z = num; }
        } else if (type === 'LWPOLYLINE') {
          if (c === 70) e.flag = parseInt(v, 10) || 0;
          else if (c === 43) e.constantWidth = num;
          else if (c === 10) {
            curVertex = { x: num, y: 0, bulge: 0 };
            e.vertices.push(curVertex);
          } else if (c === 20 && curVertex) curVertex.y = num;
          else if (c === 40 && curVertex) curVertex.startWidth = num;
          else if (c === 41 && curVertex) curVertex.endWidth = num;
          else if (c === 42 && curVertex) curVertex.bulge = num;
        } else if (type === 'ARC' || type === 'CIRCLE') {
          if (c === 10) { e.center = e.center || { x: 0, y: 0, z: 0 }; e.center.x = num; }
          else if (c === 20) { e.center = e.center || { x: 0, y: 0, z: 0 }; e.center.y = num; }
          else if (c === 30) { e.center = e.center || { x: 0, y: 0, z: 0 }; e.center.z = num; }
          else if (c === 40) e.radius = num;
          else if (c === 50) e.startAngle = num * Math.PI / 180; // LibreDWG uses radians!
          else if (c === 51) e.endAngle = num * Math.PI / 180;
        } else if (type === 'ELLIPSE') {
          if (c === 10) { e.center = e.center || { x: 0, y: 0, z: 0 }; e.center.x = num; }
          else if (c === 20) { e.center = e.center || { x: 0, y: 0, z: 0 }; e.center.y = num; }
          else if (c === 11) { e.majorAxisEndPoint = e.majorAxisEndPoint || { x: 0, y: 0, z: 0 }; e.majorAxisEndPoint.x = num; }
          else if (c === 21) { e.majorAxisEndPoint = e.majorAxisEndPoint || { x: 0, y: 0, z: 0 }; e.majorAxisEndPoint.y = num; }
          else if (c === 40) e.axisRatio = num;
          else if (c === 41) e.startAngle = num;
          else if (c === 42) e.endAngle = num;
        } else if (type === 'SPLINE') {
          if (c === 70) e.flag = parseInt(v, 10) || 0;
          else if (c === 71) e.degree = parseInt(v, 10) || 3;
          else if (c === 40) e.knots.push(num);
          else if (c === 41) e.weights.push(num);
          else if (c === 10) { curCtrl = { x: num, y: 0, z: 0 }; e.controlPoints.push(curCtrl); }
          else if (c === 20 && curCtrl) curCtrl.y = num;
          else if (c === 30 && curCtrl) curCtrl.z = num;
          else if (c === 11) { curFit = { x: num, y: 0, z: 0 }; e.fitPoints.push(curFit); }
          else if (c === 21 && curFit) curFit.y = num;
          else if (c === 31 && curFit) curFit.z = num;
        } else if (type === 'TEXT' || type === 'ATTRIB' || type === 'ATTDEF') {
          if (c === 1) e.text = p.raw;
          else if (c === 2 && type !== 'TEXT') e.tag = v;
          else if (c === 10) { e.startPoint = e.startPoint || { x: 0, y: 0 }; e.startPoint.x = num; }
          else if (c === 20) { e.startPoint = e.startPoint || { x: 0, y: 0 }; e.startPoint.y = num; }
          else if (c === 11) { e.endPoint = e.endPoint || { x: 0, y: 0 }; e.endPoint.x = num; }
          else if (c === 21) { e.endPoint = e.endPoint || { x: 0, y: 0 }; e.endPoint.y = num; }
          else if (c === 40) e.textHeight = num;
          else if (c === 50) e.rotation = num * Math.PI / 180;
          else if (c === 72) e.halign = parseInt(v, 10) || 0;
          else if (c === 73) e.valign = parseInt(v, 10) || 0;
          else if (c === 70 && type !== 'TEXT') e.flags = parseInt(v, 10) || 0;
        } else if (type === 'MTEXT') {
          if (c === 3 || c === 1) e._chunks.push(p.raw);
          else if (c === 10) { e.insertionPoint = e.insertionPoint || { x: 0, y: 0, z: 0 }; e.insertionPoint.x = num; }
          else if (c === 20) { e.insertionPoint = e.insertionPoint || { x: 0, y: 0, z: 0 }; e.insertionPoint.y = num; }
          else if (c === 11) { e.direction = e.direction || { x: 1, y: 0, z: 0 }; e.direction.x = num; }
          else if (c === 21) { e.direction = e.direction || { x: 1, y: 0, z: 0 }; e.direction.y = num; }
          else if (c === 40) e.textHeight = num;
          else if (c === 41) e.rectWidth = num;
          else if (c === 50) e.rotation = num * Math.PI / 180;
          else if (c === 71) e.attachmentPoint = parseInt(v, 10) || 1;
        } else if (type === 'INSERT') {
          if (c === 2) e.name = v;
          else if (c === 10) { e.insertionPoint = e.insertionPoint || { x: 0, y: 0, z: 0 }; e.insertionPoint.x = num; }
          else if (c === 20) { e.insertionPoint = e.insertionPoint || { x: 0, y: 0, z: 0 }; e.insertionPoint.y = num; }
          else if (c === 30) { e.insertionPoint = e.insertionPoint || { x: 0, y: 0, z: 0 }; e.insertionPoint.z = num; }
          else if (c === 41) e.xScale = num;
          else if (c === 42) e.yScale = num;
          else if (c === 43) e.zScale = num;
          else if (c === 50) e.rotation = num * Math.PI / 180;
          else if (c === 70) e.columnCount = parseInt(v, 10) || 1;
          else if (c === 71) e.rowCount = parseInt(v, 10) || 1;
          else if (c === 44) e.columnSpacing = num;
          else if (c === 45) e.rowSpacing = num;
          else if (c === 66) e.isVariableAttributes = parseInt(v, 10) === 1;
        } else if (type === 'SOLID' || type === '3DFACE' || type === 'TRACE') {
          if (c === 10) { e.corner1 = e.corner1 || { x: 0, y: 0 }; e.corner1.x = num; }
          else if (c === 20) { e.corner1 = e.corner1 || { x: 0, y: 0 }; e.corner1.y = num; }
          else if (c === 11) { e.corner2 = e.corner2 || { x: 0, y: 0 }; e.corner2.x = num; }
          else if (c === 21) { e.corner2 = e.corner2 || { x: 0, y: 0 }; e.corner2.y = num; }
          else if (c === 12) { e.corner3 = e.corner3 || { x: 0, y: 0 }; e.corner3.x = num; }
          else if (c === 22) { e.corner3 = e.corner3 || { x: 0, y: 0 }; e.corner3.y = num; }
          else if (c === 13) { e.corner4 = e.corner4 || { x: 0, y: 0 }; e.corner4.x = num; }
          else if (c === 23) { e.corner4 = e.corner4 || { x: 0, y: 0 }; e.corner4.y = num; }
        } else if (type === 'DIMENSION') {
          if (c === 2) e.name = v;
          else if (c === 1) e.text = p.raw;
          else if (c === 42) e.measurement = num;
          else if (c === 10) { e.definitionPoint = e.definitionPoint || { x: 0, y: 0, z: 0 }; e.definitionPoint.x = num; }
          else if (c === 20) { e.definitionPoint = e.definitionPoint || { x: 0, y: 0, z: 0 }; e.definitionPoint.y = num; }
          else if (c === 11) { e.textPoint = e.textPoint || { x: 0, y: 0 }; e.textPoint.x = num; }
          else if (c === 21) { e.textPoint = e.textPoint || { x: 0, y: 0 }; e.textPoint.y = num; }
          else if (c === 13) { e.subDefinitionPoint1 = e.subDefinitionPoint1 || { x: 0, y: 0, z: 0 }; e.subDefinitionPoint1.x = num; }
          else if (c === 23) { e.subDefinitionPoint1 = e.subDefinitionPoint1 || { x: 0, y: 0, z: 0 }; e.subDefinitionPoint1.y = num; }
          else if (c === 14) { e.subDefinitionPoint2 = e.subDefinitionPoint2 || { x: 0, y: 0, z: 0 }; e.subDefinitionPoint2.x = num; }
          else if (c === 24) { e.subDefinitionPoint2 = e.subDefinitionPoint2 || { x: 0, y: 0, z: 0 }; e.subDefinitionPoint2.y = num; }
        } else if (type === 'LEADER') {
          if (c === 10) { curLeaderPt = { x: num, y: 0, z: 0 }; e.vertices.push(curLeaderPt); }
          else if (c === 20 && curLeaderPt) curLeaderPt.y = num;
        } else if (type === 'POINT') {
          if (c === 10) { e.position = e.position || { x: 0, y: 0, z: 0 }; e.position.x = num; }
          else if (c === 20) { e.position = e.position || { x: 0, y: 0, z: 0 }; e.position.y = num; }
        } else if (type === 'POLYLINE') {
          if (c === 70) e.flag = parseInt(v, 10) || 0;
          else if (c === 40) e.startWidth = num;
          else if (c === 41) e.endWidth = num;
        } else if (type === 'HATCH') {
          if (c === 2) e.patternName = v;
          else if (c === 70 && !inHatchPaths) e.solidFill = parseInt(v, 10) || 0;
          else if (c === 91) { inHatchPaths = true; e._pathCount = parseInt(v, 10) || 0; }
          else if (c === 92 && inHatchPaths) {
            const pFlag = parseInt(v, 10) || 0;
            hatchVert = null;
            curEdge = null;
            if (pFlag & 2) {
              hatchEdgeMode = false;
              hatchPoly = { boundaryPathTypeFlag: pFlag, isClosed: true, hasBulge: false, vertices: [] };
              e.boundaryPaths.push(hatchPoly);
            } else {
              hatchEdgeMode = true;
              hatchPoly = null;
              hatchEdges = { boundaryPathTypeFlag: pFlag, edges: [] };
              e.boundaryPaths.push(hatchEdges);
            }
          } else if (inHatchPaths && !hatchEdgeMode && hatchPoly) {
            if (c === 72) hatchPoly.hasBulge = parseInt(v, 10) === 1;
            else if (c === 73) hatchPoly.isClosed = parseInt(v, 10) === 1;
            else if (c === 10) { hatchVert = { x: num, y: 0, bulge: 0 }; hatchPoly.vertices.push(hatchVert); }
            else if (c === 20 && hatchVert) hatchVert.y = num;
            else if (c === 42 && hatchVert) hatchVert.bulge = num;
            // 97 = source-object count that closes ONE path; the paths end after the last one or at 75
            else if (c === 75 || (c === 97 && e.boundaryPaths.length >= (e._pathCount || 1))) inHatchPaths = false;
          } else if (inHatchPaths && hatchEdgeMode && hatchEdges) {
            // 75 (hatch style) always follows the last path; 97 closes a path unless it is the fit-point
            // count of a spline edge. Checked first, so a seed point (10/20 after 98) can never land in
            // the last edge.
            const splineFitCount = c === 97 && curEdgeType === 4 && curEdge && !curEdge._fitCountSeen;
            if (splineFitCount) curEdge._fitCountSeen = true;
            if (c === 75 || (c === 97 && !splineFitCount && e.boundaryPaths.length >= (e._pathCount || 1))) {
              inHatchPaths = false;
            } else if (c === 97 && !splineFitCount) {
              curEdge = null; curEdgeType = 0;   // this path is complete; the next one starts with 92
            } else if (c === 72) {
              curEdgeType = parseInt(v, 10) || 0;
              curEdge = { type: curEdgeType };
              hatchEdges.edges.push(curEdge);
            } else if (curEdge && curEdgeType === 1) {
              if (c === 10) { curEdge.start = curEdge.start || { x: 0, y: 0 }; curEdge.start.x = num; }
              else if (c === 20) { curEdge.start = curEdge.start || { x: 0, y: 0 }; curEdge.start.y = num; }
              else if (c === 11) { curEdge.end = curEdge.end || { x: 0, y: 0 }; curEdge.end.x = num; }
              else if (c === 21) { curEdge.end = curEdge.end || { x: 0, y: 0 }; curEdge.end.y = num; }
            } else if (curEdge && curEdgeType === 2) {
              if (c === 10) { curEdge.center = curEdge.center || { x: 0, y: 0 }; curEdge.center.x = num; }
              else if (c === 20) { curEdge.center = curEdge.center || { x: 0, y: 0 }; curEdge.center.y = num; }
              else if (c === 40) curEdge.radius = num;
              else if (c === 50) curEdge.startAngle = num * Math.PI / 180;
              else if (c === 51) curEdge.endAngle = num * Math.PI / 180;
              else if (c === 73) curEdge.isCCW = parseInt(v, 10) !== 0;
            } else if (curEdge && curEdgeType === 3) {
              // Elliptic arc edge: centre, major-axis end point (relative), minor/major ratio, angles
              if (c === 10) { curEdge.center = curEdge.center || { x: 0, y: 0 }; curEdge.center.x = num; }
              else if (c === 20) { curEdge.center = curEdge.center || { x: 0, y: 0 }; curEdge.center.y = num; }
              else if (c === 11) { curEdge.majorAxis = curEdge.majorAxis || { x: 0, y: 0 }; curEdge.majorAxis.x = num; }
              else if (c === 21) { curEdge.majorAxis = curEdge.majorAxis || { x: 0, y: 0 }; curEdge.majorAxis.y = num; }
              else if (c === 40) curEdge.axisRatio = num;
              else if (c === 50) curEdge.startAngle = num * Math.PI / 180;
              else if (c === 51) curEdge.endAngle = num * Math.PI / 180;
              else if (c === 73) curEdge.isCCW = parseInt(v, 10) !== 0;
            } else if (curEdge && curEdgeType === 4) {
              // Spline edge: control points (10/20) and fit points (11/21) are kept
              if (c === 10) { curEdge.ctrl = curEdge.ctrl || []; curEdge._p = { x: num, y: 0 }; curEdge.ctrl.push(curEdge._p); }
              else if (c === 20 && curEdge._p) curEdge._p.y = num;
              else if (c === 11) { curEdge.fit = curEdge.fit || []; curEdge._f = { x: num, y: 0 }; curEdge.fit.push(curEdge._f); }
              else if (c === 21 && curEdge._f) curEdge._f.y = num;
            }
          }
        }

        p = nextPair();
      }

      if (type === 'MTEXT') {
        e.text = e._chunks.join('');
        delete e._chunks;
      }
      if (type === 'INSERT') {
        if (e.xScale == null) e.xScale = 1;
        if (e.yScale == null) e.yScale = 1;
        if (e.rotation == null) e.rotation = 0;
        e.attribs = [];
      }
      if (type === 'POLYLINE') {
        e.type = (e.flag & 8) ? 'POLYLINE3D' : 'POLYLINE2D';
        e.vertices = [];
      }

      return { entity: e, next: p };
    }

    function readEntityList(targetList, stopToken) {
      let p = nextPair();
      while (p) {
        if (p.code === 0) {
          const t = p.val.toUpperCase();
          if (t === stopToken || t === 'ENDSEC' || t === 'EOF') return p;
          const res = parseEntity(t, nextPair());
          const ent = res.entity;
          p = res.next;

          // Collect POLYLINE vertices until SEQEND
          if (ent.type === 'POLYLINE2D' || ent.type === 'POLYLINE3D') {
            while (p && p.code === 0 && p.val.toUpperCase() === 'VERTEX') {
              const vEnt = { x: 0, y: 0, z: 0, bulge: 0 };
              let vp = nextPair();
              while (vp && vp.code !== 0) {
                if (vp.code === 10) vEnt.x = parseFloat(vp.val) || 0;
                else if (vp.code === 20) vEnt.y = parseFloat(vp.val) || 0;
                else if (vp.code === 30) vEnt.z = parseFloat(vp.val) || 0;
                else if (vp.code === 42) vEnt.bulge = parseFloat(vp.val) || 0;
                else if (vp.code === 40) vEnt.startWidth = parseFloat(vp.val) || 0;
                else if (vp.code === 41) vEnt.endWidth = parseFloat(vp.val) || 0;
                vp = nextPair();
              }
              ent.vertices.push(vEnt);
              p = vp;
            }
            if (p && p.code === 0 && p.val.toUpperCase() === 'SEQEND') {
              p = nextPair();
              while (p && p.code !== 0) p = nextPair();
            }
          } else if (ent.type === 'INSERT' && ent.isVariableAttributes) {
            while (p && p.code === 0 && p.val.toUpperCase() === 'ATTRIB') {
              const ar = parseEntity('ATTRIB', nextPair());
              ent.attribs.push(ar.entity);
              p = ar.next;
            }
            if (p && p.code === 0 && p.val.toUpperCase() === 'SEQEND') {
              p = nextPair();
              while (p && p.code !== 0) p = nextPair();
            }
          }

          targetList.push(ent);
        } else {
          p = nextPair();
        }
      }
      return null;
    }

    let p = nextPair();
    while (p) {
      if (p.code === 0 && p.val.toUpperCase() === 'SECTION') {
        const secNamePair = nextPair();
        const sec = secNamePair ? secNamePair.val.toUpperCase() : '';

        if (sec === 'HEADER') {
          let curVar = '';
          p = nextPair();
          while (p && !(p.code === 0 && p.val.toUpperCase() === 'ENDSEC')) {
            if (p.code === 9) curVar = p.val.toUpperCase();
            else if (curVar === '$ACADVER' && p.code === 1) db.header.ACADVER = p.val;
            else if (curVar === '$INSUNITS' && p.code === 70) db.header.INSUNITS = parseInt(p.val, 10) || 0;
            p = nextPair();
          }
        } else if (sec === 'TABLES') {
          let curTable = '';
          p = nextPair();
          while (p && !(p.code === 0 && p.val.toUpperCase() === 'ENDSEC')) {
            if (p.code === 0 && p.val.toUpperCase() === 'TABLE') {
              const tp = nextPair();
              curTable = tp && tp.code === 2 ? tp.val.toUpperCase() : '';
              p = nextPair();
            } else if (p.code === 0 && p.val.toUpperCase() === 'LAYER' && curTable === 'LAYER') {
              const layer = { name: '0', colorIndex: 7, off: false, frozen: false, locked: false };
              p = nextPair();
              while (p && p.code !== 0) {
                if (p.code === 2) layer.name = p.val;
                else if (p.code === 62) {
                  const ci = parseInt(p.val, 10);
                  if (ci < 0) { layer.off = true; layer.colorIndex = Math.abs(ci); }
                  else layer.colorIndex = ci;
                } else if (p.code === 420) layer.color = parseInt(p.val, 10);
                else if (p.code === 70) {
                  const fl = parseInt(p.val, 10) || 0;
                  layer.frozen = !!(fl & 1);
                  layer.locked = !!(fl & 4);
                } else if (p.code === 6) layer.lineType = p.val;
                p = nextPair();
              }
              db.tables.LAYER.entries.push(layer);
            } else {
              p = nextPair();
            }
          }
        } else if (sec === 'BLOCKS') {
          p = nextPair();
          while (p && !(p.code === 0 && p.val.toUpperCase() === 'ENDSEC')) {
            if (p.code === 0 && p.val.toUpperCase() === 'BLOCK') {
              const blk = { name: '', basePoint: { x: 0, y: 0, z: 0 }, entities: [], flags: 0 };
              p = nextPair();
              while (p && p.code !== 0) {
                if (p.code === 2 || p.code === 3) { if (!blk.name) blk.name = p.val; }
                else if (p.code === 10) blk.basePoint.x = parseFloat(p.val) || 0;
                else if (p.code === 20) blk.basePoint.y = parseFloat(p.val) || 0;
                else if (p.code === 30) blk.basePoint.z = parseFloat(p.val) || 0;
                else if (p.code === 70) blk.flags = parseInt(p.val, 10) || 0;
                p = nextPair();
              }
              // Rewind one pair so readEntityList sees this code-0 entity
              if (p && p.code === 0) idx -= 2;
              p = readEntityList(blk.entities, 'ENDBLK');
              // Consume ENDBLK header pairs
              if (p && p.code === 0 && p.val.toUpperCase() === 'ENDBLK') {
                p = nextPair();
                while (p && p.code !== 0) p = nextPair();
              }
              if (blk.name) {
                blockMap.set(blk.name, blk);
                db.tables.BLOCK_RECORD.entries.push(blk);
              }
            } else {
              p = nextPair();
            }
          }
        } else if (sec === 'ENTITIES') {
          const allEnts = [];
          readEntityList(allEnts, 'ENDSEC');
          const paperEnts = [];
          for (const ent of allEnts) {
            if (ent.isInPaperSpace) paperEnts.push(ent);
            else db.entities.push(ent);
          }
          if (paperEnts.length > 0) {
            db.tables.BLOCK_RECORD.entries.push({
              name: '*Paper_Space',
              handle: 'PS_DEFAULT',
              basePoint: { x: 0, y: 0, z: 0 },
              entities: paperEnts
            });
            db.objects.LAYOUT.push({
              layoutName: 'Layout1',
              tabOrder: 1,
              paperSpaceTableId: 'PS_DEFAULT'
            });
          }
        } else {
          // Skip other sections
          p = nextPair();
          while (p && !(p.code === 0 && p.val.toUpperCase() === 'ENDSEC')) {
            p = nextPair();
          }
        }
      }
      p = nextPair();
    }

    return db;
  }

  const DxfParser = { parseDxfString };
  if (typeof module !== 'undefined' && module.exports) module.exports = DxfParser;
  root.DxfParser = DxfParser;
})(typeof globalThis !== 'undefined' ? globalThis : self);
