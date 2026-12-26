// FastPlanDWG: a small water supply plan, written as DXF, to try the app without a file.
// SPDX-License-Identifier: GPL-3.0-or-later

const LAYERS = [
  ['0', 7, 'CONTINUOUS'], ['ROAD_EDGE', 8, 'CONTINUOUS'], ['ROAD_CENTER', 2, 'CENTER'],
  ['WATER_MAIN_DI200', 4, 'CONTINUOUS'], ['DIST_HDPE_110', 5, 'CONTINUOUS'], ['OHT_ESR', 1, 'CONTINUOUS'],
  ['LABELS', 3, 'CONTINUOUS'], ['ZONE_BOUNDARY', 6, 'DASHED'], ['VIEWPORT', 8, 'CONTINUOUS']
];

export function demoDrawing() {
  const out = [];
  const put = (...pairs) => { out.push(...pairs); };
  const line = (layer, x1, y1, x2, y2) => put(0, 'LINE', 8, layer, 10, x1, 20, y1, 11, x2, 21, y2);
  const text = (layer, x, y, h, s) => put(0, 'TEXT', 8, layer, 10, x, 20, y, 40, h, 1, s);
  const insert = (layer, x, y, rot, tag) => {
    put(0, 'INSERT', 8, layer, 66, 1, 2, 'VALVE', 10, x, 20, y, 50, rot);
    put(0, 'ATTRIB', 8, 'LABELS', 10, x + 1.6, 20, y + 1.2, 40, 1.5, 1, tag, 2, 'TAG', 70, 0, 0, 'SEQEND');
  };
  const polyline = (layer, closed, width, ...xy) => {
    put(0, 'LWPOLYLINE', 8, layer, 90, xy.length / 2, 70, closed ? 1 : 0, 43, width);
    for (let i = 0; i < xy.length; i += 2) put(10, xy[i], 20, xy[i + 1]);
  };

  put(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1027', 9, '$INSUNITS', 70, 6, 0, 'ENDSEC');
  put(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER');
  for (const [name, color, type] of LAYERS) put(0, 'LAYER', 2, name, 70, 0, 62, color, 6, type);
  put(0, 'ENDTAB', 0, 'TABLE', 2, 'BLOCK_RECORD', 0, 'BLOCK_RECORD', 5, 'A1', 2, '*Paper_Space', 0, 'ENDTAB', 0, 'ENDSEC');

  put(0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'VALVE', 10, 0, 20, 0);
  line('0', -1.2, -0.8, 1.2, 0.8);
  line('0', -1.2, 0.8, 1.2, -0.8);
  line('0', -1.2, -0.8, -1.2, 0.8);
  line('0', 1.2, -0.8, 1.2, 0.8);
  put(0, 'ENDBLK', 0, 'ENDSEC');

  put(0, 'SECTION', 2, 'ENTITIES');
  polyline('ZONE_BOUNDARY', true, 0, 0, 0, 120, 0, 120, 80, 0, 80);
  for (const y of [35, 45]) line('ROAD_EDGE', 0, y, 120, y);
  for (const x of [55, 65]) line('ROAD_EDGE', x, 0, x, 80);
  line('ROAD_CENTER', 0, 40, 120, 40);
  line('ROAD_CENTER', 60, 0, 60, 80);
  polyline('WATER_MAIN_DI200', false, 0.45, 18, 62, 18, 38, 62, 38, 114, 38);
  polyline('DIST_HDPE_110', true, 0, 18, 14, 106, 14, 106, 66, 62, 66, 62, 14);
  line('DIST_HDPE_110', 18, 38, 18, 14);
  put(0, 'CIRCLE', 8, 'OHT_ESR', 10, 18, 20, 62, 40, 7.5);
  put(0, 'HATCH', 8, 'OHT_ESR', 2, 'SOLID', 70, 1, 91, 1, 92, 1, 93, 1, 72, 2, 10, 18, 20, 62, 40, 5.2, 50, 0, 51, 360, 73, 1, 97, 0, 75, 0, 76, 1, 98, 0);
  put(0, 'ARC', 8, 'OHT_ESR', 10, 18, 20, 62, 40, 9.2, 50, 20, 51, 160);
  insert('WATER_MAIN_DI200', 40, 38, 0, 'SV-1');
  insert('WATER_MAIN_DI200', 86, 38, 0, 'SV-2');
  insert('DIST_HDPE_110', 62, 24, 90, 'SV-3');
  text('OHT_ESR', 8, 73.5, 2.4, 'OHT-1 (900 KL / 20m)');
  text('LABELS', 26, 41.2, 1.9, 'DI-200 K-9 L=44.0m');
  text('LABELS', 70, 41.2, 1.9, 'DI-150 K-9 L=52.0m');
  text('LABELS', 22, 15.6, 1.7, 'HDPE-110 PN6 L=88.0m');
  text('LABELS', 67, 52, 1.7, 'J-12 GL:102.45m');
  text('LABELS', 98, 68, 1.7, 'J-18 GL:101.80m');
  text('LABELS', 3, 3, 2.2, 'ZONE-1 DISTRIBUTION PLAN (DEMO)');

  // A4 sheet: border, title and one window showing the model at 1:500
  put(0, 'LWPOLYLINE', 8, '0', 67, 1, 90, 4, 70, 1, 10, 0, 20, 0, 10, 297, 20, 0, 10, 297, 20, 210, 10, 0, 20, 210);
  put(0, 'TEXT', 8, 'LABELS', 67, 1, 10, 20, 20, 192, 40, 7, 1, 'ZONE-1 PLAN');
  put(0, 'TEXT', 8, '0', 67, 1, 10, 20, 20, 8, 40, 4, 1, 'SCALE 1:500   UNITS: METERS');
  put(0, 'VIEWPORT', 8, '0', 67, 1, 10, 148.5, 20, 105, 40, 320, 41, 230, 68, 1, 69, 1, 12, 148.5, 22, 105, 45, 230);
  put(0, 'VIEWPORT', 8, 'VIEWPORT', 67, 1, 10, 148.5, 20, 103, 40, 257, 41, 170, 68, 2, 69, 2, 12, 60, 22, 40, 45, 85);
  put(0, 'ENDSEC');

  put(0, 'SECTION', 2, 'OBJECTS', 0, 'LAYOUT', 5, 'A2', 100, 'AcDbLayout', 1, 'A4 Sheet', 71, 1, 330, 'A1', 0, 'ENDSEC', 0, 'EOF');
  return new TextEncoder().encode(out.join('\n') + '\n').buffer;
}
