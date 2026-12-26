// Reading DXF / DWG data and building scenes.
// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { aciToHex, colorForTheme, rgbToHex } from '../src/core/color.js';
import { cleanMText, cleanText, wrapText } from '../src/core/text.js';
import { displayUnit, measure, unitFor } from '../src/core/units.js';
import { bulgeArc, ocsMatrix, splinePoints } from '../src/core/geometry.js';
import { DxfReader } from '../src/core/dxf-reader.js';
import { parseDxf } from '../src/core/dxf-parser.js';
import { LIMITS } from '../src/core/scene-builder.js';
import { detectFormat, parseDrawing, trimLibreDwg } from '../src/core/parse-drawing.js';
import { demoDrawing } from '../src/app/demo.js';
import { arcs, colorOf, dwgScene, dxf, entities, firstStyle, libreDwg, modelOf, near, sceneOf, segments, texts } from './helpers.js';

const LINE = [0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 1, 21, 0];

test('colours: ACI palette, true colour, themes', () => {
  assert.equal(aciToHex(1), '#ff0000');
  assert.equal(aciToHex(5), '#0000ff');
  assert.equal(aciToHex(30), '#ff7f00');
  assert.equal(aciToHex(250), '#333333');
  assert.equal(aciToHex(999), '#ffffff');
  assert.equal(rgbToHex(0x123456), '#123456');
  assert.equal(rgbToHex(0), '#000000');
  assert.equal(colorForTheme('#ffffff', false), '#111827');
  assert.equal(colorForTheme('#000000', true), '#e8eef5');
});

test('text: MTEXT codes, and TEXT that only looks like MTEXT', () => {
  assert.equal(cleanMText('{\\fArial|b1;DI-200 %%c200mm\\P45%%d %%p1}'), 'DI-200 Ø200mm\n45° ±1');
  assert.equal(cleanMText('a\\\\Pb'), 'a\\Pb', 'an escaped backslash is not a line break');
  assert.equal(cleanMText('\\S1/2; m\\S+0.1^-0.2;'), '1/2 m+0.1/-0.2');
  assert.equal(cleanMText('\\U+0939\\U+093F'), 'हि');
  assert.equal(cleanText('C:\\Layout\\{A}'), 'C:\\Layout\\{A}', 'TEXT keeps backslashes and braces');
  assert.equal(cleanText('100%%% %%uNOTE%%u'), '100% NOTE');
  assert.equal(wrapText('one two three four', 10, 2.5).split('\n').length > 1, true);
  assert.equal(wrapText('one two', 0, 2.5), 'one two');
});

test('units: conversion, and drawings without a unit', () => {
  const mm = { unitLabel: unitFor(4).label, unitToMeters: unitFor(4).toMeters };
  assert.deepEqual(displayUnit(mm, 'm'), { factor: 0.001, label: 'm' });
  assert.deepEqual(displayUnit(mm, 'auto'), { factor: 1, label: 'mm' });
  const none = { unitLabel: unitFor(0).label, unitToMeters: unitFor(0).toMeters };
  assert.deepEqual(displayUnit(none, 'mm'), { factor: 1, label: 'mm' }, 'nothing to convert from');
});

test('measuring stays exact in survey coordinates', () => {
  const X = 512345678.25;
  const Y = 2856789012.5;
  const m = measure([{ x: X, y: Y }, { x: X + 3, y: Y }, { x: X + 3, y: Y + 4 }, { x: X, y: Y + 4 }]);
  assert.equal(m.area, 12);
  assert.equal(m.perimeter, 14);
  assert.equal(m.length, 10);
});

test('bulge arcs, splines and object coordinate systems', () => {
  const half = bulgeArc(0, 0, 10, 0, 1);
  assert.ok(near(half.cx, 5) && near(half.cy, 0) && near(half.r, 5) && near(half.sweep, Math.PI));
  assert.equal(bulgeArc(0, 0, 10, 0, 0), null);
  const quarter = bulgeArc(1, 0, 0, 1, Math.tan(Math.PI / 8));
  assert.ok(near(quarter.cx, 0) && near(quarter.cy, 0) && near(quarter.start, 0));

  const pts = splinePoints([{ x: 0, y: 0 }, { x: 5, y: 10 }, { x: 10, y: 0 }], 2, null, null);
  assert.deepEqual(pts.slice(0, 2), [0, 0]);
  assert.ok(near(pts.at(-2), 10) && near(pts.at(-1), 0), 'reaches the last point');
  assert.ok(near(Math.max(...pts.filter((_, i) => i % 2)), 5));

  assert.equal(ocsMatrix({ x: 0, y: 0, z: 1 }), null);
  const flipped = ocsMatrix({ x: 0, y: 0, z: -1 });
  assert.ok(near(flipped[0], -1) && near(flipped[3], 1));
});

test('DXF reader: numbers, line ends, damaged lines', () => {
  const r = new DxfReader(new TextEncoder().encode(' 10\r\n-12.50\r\n20\r\n1.5E+03\r\nrubbish\r\n30\r\n0.1234567890123456789\r\n40\r\n+7'));
  const seen = [];
  while (r.next()) seen.push([r.code, r.num()]);
  assert.deepEqual(seen, [[10, -12.5], [20, 1500], [30, 0.12345678901234568], [40, 7]]);
});

test('DXF text encoding follows version and code page', () => {
  const file = (version, page, bytes) => {
    const head = dxf(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, version, 9, '$DWGCODEPAGE', 3, page, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', 0, 'TEXT', 8, '0', 10, 0, 20, 0, 40, 1, 1);
    const tail = new TextEncoder().encode('\n0\nENDSEC\n0\nEOF\n');
    return new Uint8Array([...head, ...bytes, ...tail]);
  };
  const read = (...a) => texts(sceneOf(file(...a)).layouts[0])[0].text;
  assert.equal(read('AC1015', 'ANSI_1251', [0xcf, 0xeb, 0xe0, 0xed]), 'План');
  assert.equal(read('AC1015', 'ANSI_936', [0xcd, 0xbc]), '图');
  assert.equal(read('AC1027', 'ANSI_1252', new TextEncoder().encode('नक्शा')), 'नक्शा');
});

test('layers: colour, off, frozen; entities on layer 0 take the layer of their insert', () => {
  const s = sceneOf(dxf(
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER',
    0, 'LAYER', 2, 'PIPES', 70, 0, 62, 4,
    0, 'LAYER', 2, 'OFF', 70, 0, 62, -1,
    0, 'LAYER', 2, 'FROZEN', 70, 1, 62, 2,
    0, 'LAYER', 2, 'TRUE', 70, 0, 62, 7, 420, 0x112233,
    0, 'ENDTAB', 0, 'ENDSEC',
    0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'B', 10, 0, 20, 0, LINE, 0, 'ENDBLK', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES', 0, 'INSERT', 8, 'pipes', 2, 'b', 10, 5, 20, 5, 0, 'ENDSEC', 0, 'EOF'
  ));
  const by = Object.fromEntries(s.layers.map((l) => [l.name, l]));
  assert.equal(by.PIPES.hex, '#00ffff');
  assert.equal(by.OFF.visible, false);
  assert.equal(by.FROZEN.visible, false);
  assert.equal(by.TRUE.hex, '#112233');
  const style = firstStyle(s.layouts[0].segs);
  assert.equal(s.layers[s.styles.layer[style]].name, 'PIPES');
  assert.equal(colorOf(s, style), '#00ffff');
  assert.deepEqual(segments(s.layouts[0]), [[5, 5, 6, 5]]);
});

test('true black (420 = 0) is a colour in DXF', () => {
  const s = sceneOf(entities(LINE, 420, 0));
  assert.equal(colorOf(s, firstStyle(s.layouts[0].segs)), '#000000');
});

test('polylines: closing, bulges, widths and tapered arrow heads', () => {
  const l = modelOf(0, 'LWPOLYLINE', 8, '0', 90, 3, 70, 1, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0, 10, 10, 20, 10);
  assert.equal(l.segs.count, 2);
  assert.equal(l.arcs.count, 1, 'a bulge stays a true arc');
  const wide = sceneOf(entities(0, 'LWPOLYLINE', 8, '0', 90, 2, 43, 0.5, 10, 0, 20, 0, 10, 10, 20, 0));
  assert.equal(wide.styles.width[firstStyle(wide.layouts[0].segs)], 0.5);
  const arrow = modelOf(0, 'LWPOLYLINE', 8, '0', 90, 2, 10, 0, 20, 0, 40, 0, 41, 2, 10, 5, 20, 0);
  assert.equal(arrow.fills.count, 1);
  assert.deepEqual(Array.from(arrow.fills.box), [0, -1, 5, 1]);
});

test('old POLYLINE: curve frame points are skipped, polyface meshes show their edges', () => {
  const v = (x, y, f) => [0, 'VERTEX', 8, '0', 10, x, 20, y, 70, f];
  const fit = modelOf(0, 'POLYLINE', 8, '0', 66, 1, 70, 4, v(0, 0, 16), v(0, 0, 8), v(1, 1, 8), v(5, 9, 16), v(2, 0, 8), 0, 'SEQEND');
  assert.deepEqual(segments(fit), [[0, 0, 1, 1], [1, 1, 2, 0]]);
  const face = modelOf(0, 'POLYLINE', 8, '0', 66, 1, 70, 64, v(1, 1, 192), v(2, 1, 192), v(2, 2, 192), [v(0, 0, 128), 71, 1, 72, 2, 73, -3], 0, 'SEQEND');
  assert.equal(face.segs.count, 2, 'the negative index hides one edge');
  assert.ok(face.full[0] >= 1, 'face records are not points');
});

test('arcs inside mirrored and squeezed blocks', () => {
  const block = (sx, sy) => sceneOf(dxf(
    0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'B', 10, 0, 20, 0, 0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 1, 50, 0, 51, 90, 0, 'ENDBLK', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES', 0, 'INSERT', 8, '0', 2, 'B', 10, 0, 20, 0, 41, sx, 42, sy, 0, 'ENDSEC', 0, 'EOF'
  )).layouts[0];
  const [, , r, start, sweep] = arcs(block(-2, 2))[0];
  assert.ok(near(r, 2) && near(sweep, Math.PI / 2));
  assert.ok(near(Math.cos(start), 0) && near(Math.sin(start), 1), 'the first quadrant lands in the second');
  const squeezed = block(2, 1);
  assert.equal(squeezed.arcs.count, 0);
  assert.ok(squeezed.segs.count > 8, 'an ellipse is drawn as lines');
});

test('text in mirrored blocks is mirrored, not turned upside down; insert grids work', () => {
  const s = sceneOf(dxf(
    0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'T', 10, 0, 20, 0, 0, 'TEXT', 8, '0', 10, 1, 20, 0, 40, 2, 1, 'A', 0, 'ENDBLK', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES',
    0, 'INSERT', 8, '0', 2, 'T', 10, 10, 20, 0, 41, -1,
    0, 'INSERT', 8, '0', 2, 'T', 10, 0, 20, 50, 70, 3, 71, 2, 44, 10, 45, 20,
    0, 'ENDSEC', 0, 'EOF'
  ));
  const [m, ...grid] = texts(s.layouts[0]);
  assert.ok(near(m.x, 9) && near(Math.abs(m.rot), Math.PI) && m.tall === -1, 'half turn plus flip = mirrored left to right');
  assert.equal(grid.length, 6);
  assert.deepEqual([grid[5].x, grid[5].y], [21, 70]);
});

test('TEXT alignment: middle, fit between two points, missing second point', () => {
  const [mid, fit, lone] = texts(modelOf(
    0, 'TEXT', 8, '0', 10, 1, 20, 1, 11, 5, 21, 6, 40, 2, 72, 4, 1, 'MID',
    0, 'TEXT', 8, '0', 10, 0, 20, 0, 11, 30, 21, 40, 40, 2, 72, 5, 1, 'FIT',
    0, 'TEXT', 8, '0', 10, 7, 20, 8, 40, 2, 72, 1, 1, 'LONE'
  ));
  assert.deepEqual([mid.x, mid.y, mid.ha, mid.va], [5, 6, 1, 2]);
  assert.ok(fit.x === 0 && fit.y === 0 && fit.fit === 50 && near(fit.rot, Math.atan2(40, 30)));
  assert.deepEqual([lone.x, lone.y, lone.ha, lone.va], [7, 8, 0, 0]);
});

test('MTEXT of AutoCAD 2018 is not moved by its embedded object', () => {
  const [t] = texts(modelOf(0, 'MTEXT', 8, '0', 10, 5, 20, 6, 40, 2, 71, 5, 1, 'HELLO', 101, 'Embedded Object', 10, 900, 20, 900, 40, 77, 1, 'no'));
  assert.deepEqual([t.text, t.x, t.y, t.h, t.ha, t.va], ['HELLO', 5, 6, 2, 1, 2]);
});

test('attributes and dimensions', () => {
  const l = modelOf(
    0, 'INSERT', 8, '0', 66, 1, 2, 'NONE', 10, 0, 20, 0,
    0, 'ATTRIB', 8, '0', 10, 1, 20, 2, 40, 2, 1, 'SHOWN', 2, 'TAG', 70, 0,
    0, 'ATTRIB', 8, '0', 10, 1, 20, 2, 40, 2, 1, 'HIDDEN', 2, 'TAG', 70, 1, 0, 'SEQEND',
    0, 'DIMENSION', 8, '0', 2, '*D1', 11, 5, 21, 5, 13, 0, 23, 0, 14, 10, 24, 0, 42, 10, 1, '<> m'
  );
  assert.deepEqual(texts(l).map((t) => t.text), ['SHOWN', '10.00 m']);
  assert.equal(l.segs.count, 1);
});

test('hatches: islands, edge arcs, seed points, pattern lines', () => {
  const ring = (a, b) => [92, 2, 72, 0, 73, 1, 93, 4, 10, a, 20, a, 10, b, 20, a, 10, b, 20, b, 10, a, 20, b, 97, 0];
  const solid = modelOf(0, 'HATCH', 8, '0', 2, 'SOLID', 70, 1, 91, 2, ring(0, 10), ring(3, 7), 75, 0, 76, 1, 98, 1, 10, 999, 20, 999);
  assert.equal(solid.fills.count, 1);
  assert.equal(solid.fills.first[1] - solid.fills.first[0], 2, 'outer ring and island');
  assert.deepEqual(Array.from(solid.fills.box), [0, 0, 10, 10], 'the seed point is not part of it');

  const edges = modelOf(0, 'HATCH', 8, '0', 2, 'SOLID', 70, 1, 91, 1, 92, 1, 93, 2,
    72, 1, 10, 0, 20, 0, 11, 10, 21, 0,
    72, 2, 10, 5, 20, 0, 40, 5, 50, 0, 51, 180, 73, 1, 97, 0, 75, 0, 76, 1, 98, 0);
  assert.ok(near(edges.fills.box[3], 5) && near(edges.fills.box[1], 0), 'half disc above the line');

  const cw = modelOf(0, 'HATCH', 8, '0', 2, 'SOLID', 70, 1, 91, 1, 92, 1, 93, 2,
    72, 1, 10, 10, 20, 0, 11, 0, 21, 0,
    72, 2, 10, 5, 20, 0, 40, 5, 50, 180, 51, 360, 73, 0, 97, 0, 75, 0, 76, 1, 98, 0);
  assert.ok(near(cw.fills.box[3], 5) && near(cw.fills.box[1], 0), 'a clockwise edge continues where the line ended');

  const lines = modelOf(0, 'HATCH', 8, '0', 2, 'ANSI31', 70, 0, 91, 2, ring(0, 10), ring(3, 7), 75, 0, 76, 1, 52, 0, 41, 1, 77, 0, 78, 1,
    53, 0, 43, 0, 44, 0.5, 45, 0, 46, 1, 79, 0, 98, 0);
  assert.equal(lines.fills.count, 0);
  assert.equal(lines.segs.count, 10 + 4, 'ten rows, four of them interrupted by the island');
});

test('DXF sheets: real names, order, windows into the model, frozen layers', () => {
  const s = sceneOf(demoDrawing() && new Uint8Array(demoDrawing()));
  assert.deepEqual(s.layouts.map((l) => l.name), ['Model', 'A4 Sheet']);
  const [vp, ...rest] = s.layouts[1].viewports;
  assert.equal(rest.length, 0, 'the sheet itself is not a window');
  const [a, b, c, d, e, f] = vp.matrix;
  assert.ok(near(a * 60 + c * 40 + e, 148.5) && near(b * 60 + d * 40 + f, 103), 'the shown centre sits in the window centre');
  assert.ok(near(a, 2), 'scale 1:500 in metres is 2 mm per metre');

  const two = sceneOf(dxf(
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 0, 'LAYER', 5, '1F', 2, 'ICE', 70, 0, 62, 1, 0, 'ENDTAB',
    0, 'TABLE', 2, 'BLOCK_RECORD', 0, 'BLOCK_RECORD', 5, 'A', 2, '*Paper_Space', 0, 'BLOCK_RECORD', 5, 'B', 2, '*Paper_Space0', 0, 'ENDTAB', 0, 'ENDSEC',
    0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, '*Paper_Space0', 10, 0, 20, 0, LINE, 0, 'ENDBLK', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES', LINE, LINE, 67, 1,
    0, 'VIEWPORT', 8, '0', 67, 1, 10, 50, 20, 50, 40, 100, 41, 100, 68, 1, 69, 2, 12, 0, 22, 0, 17, 1000, 27, 2000, 45, 50, 51, 90, 331, '1f',
    0, 'ENDSEC',
    0, 'SECTION', 2, 'OBJECTS', 0, 'LAYOUT', 100, 'AcDbPlotSettings', 1, 'printer', 100, 'AcDbLayout', 1, 'Second', 71, 2, 330, 'A',
    0, 'LAYOUT', 100, 'AcDbLayout', 1, 'First', 71, 1, 330, 'B', 0, 'ENDSEC', 0, 'EOF'
  ));
  assert.deepEqual(two.layouts.map((l) => l.name), ['Model', 'First', 'Second']);
  const [w] = two.layouts[2].viewports;
  assert.deepEqual(w.frozen.map((id) => two.layers[id].name), ['ICE']);
  const at = (x, y) => [w.matrix[0] * x + w.matrix[2] * y + w.matrix[4], w.matrix[1] * x + w.matrix[3] * y + w.matrix[5]];
  assert.ok(near(at(1000, 2000)[0], 50) && near(at(1000, 2000)[1], 50), 'target point in the centre');
  assert.ok(near(at(1010, 2000)[0], 50) && near(at(1010, 2000)[1], 70), 'turned by 90 degrees, scale 2');
});

test('DWG: sheets do not leak into the model, layer colours and attributes are kept', () => {
  const line = (x) => ({ type: 'LINE', layer: 'A', colorIndex: 256, startPoint: { x, y: 0 }, endPoint: { x: x + 1, y: 0 } });
  const attribute = { type: 'ATTRIB', layer: 'A', colorIndex: 256, flags: 0, text: { text: 'TITLE', startPoint: { x: 3, y: 4 }, textHeight: 2, rotation: 0, halign: 0, valign: 0 } };
  const insert = { type: 'INSERT', name: 'X', layer: 'A', insertionPoint: { x: 0, y: 0 }, attribs: [attribute] };
  const view = (id, flags) => ({ type: 'VIEWPORT', layer: 'A', viewportId: id, status: 0, statusBitFlags: flags, width: 10, height: 10, viewHeight: 10, viewportCenter: { x: 5, y: 5 }, displayCenter: { x: 0, y: 0 } });
  const paper = [line(500), view(7, 0), view(8, 0), view(9, 0x20000)];
  const s = dwgScene({
    header: { INSUNITS: 6 },
    tables: {
      LAYER: { entries: [{ name: 'A', handle: '10', colorIndex: 1, color: 0xffffff }, { name: 'B', handle: '11', colorIndex: 256, color: 0x00ff00 }] },
      BLOCK_RECORD: { entries: [
        { name: '*Model_Space', handle: '1F', entities: [line(0), insert] },
        { name: '*Paper_Space', handle: '2F', entities: paper }
      ] }
    },
    objects: { LAYOUT: [{ layoutName: 'Sheet', tabOrder: 1, paperSpaceTableId: '2f' }] },
    entities: [line(0), insert, attribute, ...paper]
  });
  assert.deepEqual(s.layers.map((l) => l.hex), ['#ffffff', '#ff0000', '#00ff00']);
  const [model, sheet] = s.layouts;
  assert.equal(model.segs.count, 1, 'only the model line');
  assert.deepEqual(texts(model).map((t) => [t.text, t.x, t.y]), [['TITLE', 3, 4]]);
  assert.equal(sheet.name, 'Sheet');
  assert.equal(sheet.viewports.length, 1, 'neither the sheet view nor the one switched off');
});

test('DWG: bit 1 of a polyline means "has a normal", not "closed"', () => {
  const poly = (flag) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] });
  const count = (flag) => dwgScene({ tables: { BLOCK_RECORD: { entries: [{ name: '*Model_Space', handle: '1', entities: [poly(flag)] }] } } }).layouts[0].segs.count;
  assert.equal(count(1), 2);
  assert.equal(count(512), 3);
});

test('fit ignores strays but keeps a legitimate far corner', () => {
  const grid = [];
  for (let i = 0; i < 200; i++) grid.push(0, 'LINE', 8, '0', 10, i, 20, 0, 11, i, 21, 100);
  const stray = modelOf(grid, 0, 'LINE', 8, '0', 10, 1e7, 20, 1e7, 11, 1e7 + 1, 21, 1e7);
  assert.ok(stray.view[2] < 300 && stray.full[2] > 1e6);
  const corner = modelOf(grid, 0, 'LINE', 8, '0', 10, 600, 20, 0, 11, 600, 21, 100);
  assert.ok(corner.view[2] >= 600);
  const label = modelOf(grid, 0, 'TEXT', 8, '0', 10, 5e5, 20, 5e5, 40, 1, 1, 'lost');
  assert.ok(label.view[2] < 300);
});

test('packed layout: every primitive is kept, boxes hold their content', () => {
  const pairs = [];
  for (let i = 0; i < 5000; i++) {
    const a = (i * 7919) % 1000;
    const b = (i * 104729) % 1000;
    pairs.push(0, 'LINE', 8, `L${i % 5}`, 62, 1 + (i % 9), 10, a, 20, b, 11, a + 3, 21, b + 2);
  }
  const s = sceneOf(entities(pairs));
  const { segs } = s.layouts[0];
  assert.equal(segs.count, 5000);
  assert.equal(new Set(segments(s.layouts[0]).map(String)).size, new Set(Array.from({ length: 5000 }, (_, i) => `${(i * 7919) % 1000},${(i * 104729) % 1000}`)).size);
  assert.equal(segs.styleChunks[s.styles.count], segs.chunkFirst.length - 1);
  for (let k = 0; k < segs.chunkFirst.length - 1; k++) {
    assert.ok(segs.chunkFirst[k + 1] - segs.chunkFirst[k] <= 64);
    for (let i = segs.chunkFirst[k] * 4; i < segs.chunkFirst[k + 1] * 4; i += 2) {
      assert.ok(segs.data[i] >= segs.chunkBox[k * 4] && segs.data[i] <= segs.chunkBox[k * 4 + 2]);
      assert.ok(segs.data[i + 1] >= segs.chunkBox[k * 4 + 1] && segs.data[i + 1] <= segs.chunkBox[k * 4 + 3]);
    }
  }
});

test('hostile files end quickly: blocks that multiply, contain themselves, or ask for huge grids', () => {
  const before = { ...LIMITS };
  LIMITS.visits = 50000;
  try {
    const blocks = [];
    for (let i = 0; i < 12; i++) {
      blocks.push(0, 'BLOCK', 2, `B${i}`, 10, 0, 20, 0);
      for (let k = 0; k < 10; k++) blocks.push(0, 'INSERT', 8, '0', 2, `B${i + 1}`, 10, k, 20, 0);
      blocks.push(0, 'ENDBLK');
    }
    blocks.push(0, 'BLOCK', 2, 'B12', 10, 0, 20, 0, LINE, 0, 'ENDBLK', 0, 'BLOCK', 2, 'SELF', 10, 0, 20, 0, LINE, 0, 'INSERT', 8, '0', 2, 'SELF', 0, 'ENDBLK');
    const run = (...inserts) => sceneOf(dxf(0, 'SECTION', 2, 'BLOCKS', blocks, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', inserts, 0, 'ENDSEC', 0, 'EOF'));
    assert.equal(run(0, 'INSERT', 8, '0', 2, 'B0').meta.truncated, true);
    assert.equal(run(0, 'INSERT', 8, '0', 2, 'SELF').layouts[0].segs.count, 1);
    assert.equal(run(0, 'INSERT', 8, '0', 2, 'B12', 70, 32000, 71, 32000, 44, 1, 45, 1).meta.truncated, true);
  } finally {
    Object.assign(LIMITS, before);
  }
  const dense = modelOf(0, 'HATCH', 8, '0', 2, 'X', 70, 0, 91, 1, 92, 2, 73, 1, 93, 3, 10, 0, 20, 0, 10, 1e6, 20, 0, 10, 0, 20, 1e6, 75, 0, 78, 1, 53, 0, 43, 0, 44, 0, 45, 0, 46, 1e-6, 79, 0, 98, 0);
  assert.ok(dense.segs.count === 0 && dense.fills.count === 1, 'a pattern that dense becomes a tint');
});

test('damaged files never hang or crash the parser', () => {
  const good = new Uint8Array(demoDrawing());
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 300; round++) {
    const bad = good.slice(0, round % 3 ? good.length : rnd(good.length));
    for (let k = 0; k < 1 + (round % 40); k++) bad[rnd(bad.length || 1)] = rnd(256);
    try { sceneOf(bad); } catch (err) { assert.equal(err.message, 'E_NOT_CAD'); }
  }
});

test('file type comes from the content, and errors say what is wrong', async () => {
  const bytes = (s) => new TextEncoder().encode(s);
  assert.equal(detectFormat(bytes('AC1032\0\0')), 'DWG');
  assert.equal(detectFormat(bytes('AutoCAD Binary DXF\r\n\x1a\0')), 'BINARY_DXF');
  assert.equal(detectFormat(bytes('999\r\nmade by x\r\n  0\r\nSECTION\r\n')), 'DXF');
  assert.equal(detectFormat(bytes('<html>not a drawing</html>')), null);
  const fails = (b, code) => assert.rejects(parseDrawing(b.buffer, 'a.dwg', () => assert.fail('engine not needed')), { message: code });
  await fails(new Uint8Array(0), 'E_EMPTY');
  await fails(bytes('PK\x03\x04 zip'), 'E_NOT_CAD');
  await fails(entities([]), 'E_NO_CONTENT');
  // LibreDWG hands back an empty database for a DWG it cannot make sense of.
  const engine = async () => ({ lib: { dwg_read_data: () => 1, convert: () => ({}), dwg_free() {} }, types: {} });
  await assert.rejects(parseDrawing(bytes('AC1027 damaged').buffer, 'a.dwg', engine), { message: 'E_DECODE' });
});

test('LibreDWG: same drawing with and without the parts that are skipped', async () => {
  let h = 0x100;
  const ent = (type, sub, ...rest) => [0, type, 5, (h++).toString(16), 100, 'AcDbEntity', 8, 'A', 100, sub, ...rest];
  const text = new TextDecoder().decode(dxf(
    0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1015', 9, '$HANDSEED', 5, 'FFFF', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC',
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 5, 2, 100, 'AcDbSymbolTable', 70, 2,
    0, 'LAYER', 5, 10, 100, 'AcDbSymbolTableRecord', 100, 'AcDbLayerTableRecord', 2, '0', 70, 0, 62, 7, 6, 'CONTINUOUS',
    0, 'LAYER', 5, 11, 100, 'AcDbSymbolTableRecord', 100, 'AcDbLayerTableRecord', 2, 'A', 70, 0, 62, 1, 6, 'CONTINUOUS',
    0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES',
    ent('LINE', 'AcDbLine', 10, 0, 20, 0, 30, 0, 11, 100, 21, 50, 31, 0),
    ent('CIRCLE', 'AcDbCircle', 10, 50, 20, 25, 30, 0, 40, 12.5),
    ent('LWPOLYLINE', 'AcDbPolyline', 90, 3, 70, 1, 43, 0, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0, 10, 10, 20, 10),
    ent('TEXT', 'AcDbText', 10, 5, 20, 5, 30, 0, 40, 2.5, 1, 'Hello', 100, 'AcDbText'),
    0, 'ENDSEC', 0, 'EOF'
  ));
  const { mod, lib } = await libreDwg();
  const convert = () => {
    const ptr = lib.dwg_read_data(text, mod.Dwg_File_Type.DXF);
    assert.ok(ptr);
    const db = lib.convert(ptr);
    lib.dwg_free(ptr);
    return dwgScene(db);
  };
  const full = convert();
  trimLibreDwg(lib, mod.Dwg_Object_Type);
  const quick = convert();
  assert.deepEqual(quick, full);
  const own = sceneOf(new TextEncoder().encode(text));
  assert.deepEqual(segments(quick.layouts[0]), segments(own.layouts[0]), 'both readers agree');
  assert.deepEqual(arcs(quick.layouts[0]), arcs(own.layouts[0]));
  assert.deepEqual(texts(quick.layouts[0]), texts(own.layouts[0]));
  assert.equal(quick.layers[1].hex, '#ff0000', 'an indexed layer colour is not overruled by the filler white');
  assert.equal(parseDxf(new TextEncoder().encode(text)).insUnits, 4);
});
