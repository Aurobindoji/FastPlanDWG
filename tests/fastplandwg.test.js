/* FastPlanDWG — Automated Unit & Integration Test Suite */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const CadAci = require(path.join(ROOT, 'src', 'cad_aci.js'));
const DxfParser = require(path.join(ROOT, 'src', 'dxf_parser.js'));
const CadGeometry = require(path.join(ROOT, 'src', 'cad_geometry.js'));

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

async function main() {
  // Test 1: ACI 256 palette, Theme adaptive color mapping, $INSUNITS, Text cleaner
  await runTest('1. ACI palette, theme mapping, units & MTEXT cleaner', async () => {
    assert.strictEqual(CadAci.aciToHex(1), '#ff0000');
    assert.strictEqual(CadAci.aciToHex(4), '#00ffff');
    assert.strictEqual(CadAci.aciToHex(7), '#ffffff');
    assert.strictEqual(CadAci.trueColorToHex(0x123456), '#123456');

    // Theme adaptation: white flips to ink-dark on White Paper, black flips to light on Dark CAD
    assert.strictEqual(CadAci.mapColorForTheme('#ffffff', false), '#111827');
    assert.strictEqual(CadAci.mapColorForTheme('#000000', true), '#e8eef5');

    assert.strictEqual(CadAci.getUnitSpec(6).label, 'm');
    assert.strictEqual(CadAci.getUnitSpec(4).toMeters, 0.001);
    assert.strictEqual(CadAci.getUnitSpec(2).label, 'ft');

    assert.strictEqual(CadAci.cleanCadText('{\\fArial|b1;DI-200 %%c200mm\\P45%%d %%p1}'), 'DI-200 Ø200mm\n45° ±1');
  });

  // Test 2: Full DXF Parsing + Geometry Tessellation (Bulge, Spline, Solid, Hatch, Block INSERT, Layouts)
  await runTest('2. DXF parsing, tessellation, blocks, layouts & spatial index', async () => {
    const sampleDxf = [
      '0', 'SECTION', '2', 'HEADER',
      '9', '$ACADVER', '1', 'AC1027',
      '9', '$INSUNITS', '70', '6',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES',
      '0', 'TABLE', '2', 'LAYER',
      '0', 'LAYER', '2', '0', '70', '0', '62', '7',
      '0', 'LAYER', '2', 'PIPES', '70', '0', '62', '4', '6', 'DASHED',
      '0', 'LAYER', '2', 'HIDDEN_LAY', '70', '0', '62', '-1',
      '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '2', 'VALVE', '70', '0', '10', '0', '20', '0', '30', '0',
      '0', 'LINE', '8', '0', '10', '-1', '20', '-1', '11', '1', '21', '1',
      '0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '40', '1.5',
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '8', 'PIPES', '10', '0', '20', '0', '11', '50', '21', '0',
      '0', 'LWPOLYLINE', '8', 'PIPES', '70', '1', '43', '0.3',
      '10', '0', '20', '0', '42', '0.5', '10', '20', '20', '0', '42', '0', '10', '20', '20', '15',
      '0', 'ARC', '8', 'PIPES', '10', '10', '20', '10', '40', '5', '50', '0', '51', '180',
      '0', 'SPLINE', '8', 'PIPES', '71', '2',
      '10', '0', '20', '20', '10', '10', '20', '30', '10', '20', '20', '20',
      '0', 'SOLID', '8', 'PIPES', '10', '0', '20', '0', '11', '2', '21', '0', '12', '0', '22', '2', '13', '2', '23', '2',
      '0', 'INSERT', '8', 'PIPES', '2', 'VALVE', '10', '25', '20', '0', '41', '2', '42', '2', '50', '45',
      '0', 'TEXT', '8', 'PIPES', '10', '10', '20', '5', '40', '2.5', '1', 'J-42 DI-200',
      '0', 'MTEXT', '8', 'PIPES', '10', '30', '20', '8', '40', '2.0', '1', '{\\fArial;OHT-1\\P900 KL}',
      // Paper space entity
      '0', 'LINE', '8', '0', '67', '1', '10', '0', '20', '0', '11', '210', '21', '297',
      '0', 'ENDSEC', '0', 'EOF'
    ].join('\n');

    const db = DxfParser.parseDxfString(sampleDxf);
    const scene = CadGeometry.buildSceneSet(db, { fileName: 'test.dxf', format: 'DXF' });

    assert.strictEqual(scene.meta.unitLabel, 'm');
    assert.strictEqual(scene.layouts.length, 2, 'Expected Model + Layout1');
    const model = scene.layouts[0];
    assert.ok(model.segCount > 25, `Expected >25 tessellated segments, got ${model.segCount}`);
    assert.ok(model.circCount >= 1, `Expected >=1 native circle, got ${model.circCount}`);
    assert.strictEqual(model.fills.length, 1, 'Expected 1 SOLID fill');
    assert.strictEqual(model.texts.length, 2, 'Expected 2 texts');
    assert.strictEqual(model.texts[1].text, 'OHT-1\n900 KL');

    const hiddenLay = scene.layers.find(l => l.name === 'HIDDEN_LAY');
    assert.ok(hiddenLay && hiddenLay.visible === false, 'Negative ACI layer should start OFF');

    const grid = CadGeometry.buildSpatialIndex(model);
    assert.strictEqual(grid.N, 96);
    assert.ok(model.snapKind.length > 10, 'Expected OSNAP points');
  });

  // Test 3: Real GNU LibreDWG WASM Runtime Verification
  await runTest('3. GNU LibreDWG WASM load, read, convert & dwg_free', async () => {
    const modUrl = pathToFileURL(path.join(ROOT, 'node_modules', '@mlightcad', 'libredwg-web', 'dist', 'libredwg-web.js')).href;
    const wasmDir = path.join(ROOT, 'node_modules', '@mlightcad', 'libredwg-web', 'wasm');
    const mod = await import(modUrl);
    const lib = await mod.LibreDwg.create(wasmDir);
    assert.ok(lib && typeof lib.dwg_read_data === 'function', 'LibreDwg instance must expose dwg_read_data');

    // Feed a valid R2000 (AC1015) DXF through LibreDWG's native C parser -> convert() -> dwg_free()
    const miniDxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '9', '$HANDSEED', '5', 'FFFF', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES',
      '0', 'TABLE', '2', 'LAYER', '70', '1',
      '0', 'LAYER', '5', '10', '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS',
      '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '5', '100', '100', 'AcDbEntity', '8', '0', '100', 'AcDbLine', '10', '0', '20', '0', '30', '0', '11', '100', '21', '50', '31', '0',
      '0', 'CIRCLE', '5', '101', '100', 'AcDbEntity', '8', '0', '100', 'AcDbCircle', '10', '50', '20', '25', '30', '0', '40', '12.5',
      '0', 'ENDSEC', '0', 'EOF'
    ].join('\n');

    const ptr = lib.dwg_read_data(miniDxf, mod.Dwg_File_Type.DXF);
    assert.ok(ptr, 'LibreDWG WASM should parse valid CAD stream');
    const db = lib.convert(ptr);
    lib.dwg_free(ptr);

    assert.ok(db && Array.isArray(db.entities) && db.entities.length >= 2, 'LibreDWG convert() should return entities');
    const scene = CadGeometry.buildSceneSet(db, { fileName: 'wasm_test.dwg', format: 'DWG' });
    assert.ok(scene.layouts[0].segCount >= 1 && scene.layouts[0].circCount >= 1, `Expected LINE segs + native CIRCLE, got segs=${scene.layouts[0].segCount}, circs=${scene.layouts[0].circCount}`);
  });

  // Test 4: Staged Android www/ Assets & Zero Missing DOM IDs Guard
  await runTest('4. Staged Android www/ integrity & zero missing DOM IDs', async () => {
    const www = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www');
    const required = [
      'index.html',
      'styles/app.css',
      'src/cad_aci.js',
      'src/dxf_parser.js',
      'src/cad_geometry.js',
      'src/dwg_worker.js',
      'src/dwg_loader.js',
      'src/cad_renderer.js',
      'src/mobile_app.js',
      'vendor/dist/libredwg-web.js',
      'vendor/wasm/libredwg-web.js',
      'vendor/wasm/libredwg-web.wasm'
    ];
    for (const rel of required) {
      const full = path.join(www, rel);
      assert.ok(fs.existsSync(full), `Missing staged asset: ${rel}`);
      assert.ok(fs.statSync(full).size > 0, `Empty staged asset: ${rel}`);
    }

    // Verify EVERY $('id') in mobile_app.js exists as id="..." in index.html
    const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(www, 'src', 'mobile_app.js'), 'utf8');
    const idRe = /\$\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g;
    let m;
    const missing = [];
    while ((m = idRe.exec(js)) !== null) {
      const id = m[1];
      if (!html.includes(`id="${id}"`)) missing.push(id);
    }
    assert.deepStrictEqual(missing, [], `Missing DOM IDs in index.html: ${missing.join(', ')}`);
  });

  // Test 5: Android Manifest & Gradle Release Sanity
  await runTest('5. Android Manifest CAD intents & Gradle config sanity', async () => {
    const manifest = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
    assert.ok(manifest.includes('FastPlanDWG'), 'App label must be FastPlanDWG');
    assert.ok(manifest.includes('application/acad'), 'Manifest must register DWG MIME type');
    assert.ok(manifest.includes('\\.dwg'), 'Manifest must register .dwg pathPattern');
    assert.ok(manifest.includes('\\.dxf'), 'Manifest must register .dxf pathPattern');

    const gradle = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
    assert.ok(gradle.includes("applicationId 'com.fastplandwg.viewer'"));
    // Ensure .wasm is NOT in noCompress so APK stays ~3 MB
    assert.ok(!/noCompress[^\n]*wasm/.test(gradle), '.wasm should remain ZIP-compressed in APK');
  });

  // Test 6: hatch islands stay holes; paper-space viewports clip model space
  await runTest('6. Hatch islands (even-odd rings) and viewport clipping', async () => {
    const dxf = [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'HATCH', '8', 'H', '70', '1', '91', '2',
      '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10', '97', '0',
      '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '3', '20', '3', '10', '7', '20', '3', '10', '7', '20', '7', '10', '3', '20', '7', '97', '0',
      '75', '0', '76', '1', '98', '0',
      '0', 'ENDSEC', '0', 'EOF'
    ].join('\n');
    const db = DxfParser.parseDxfString(dxf);
    const model = CadGeometry.buildSceneSet(db, { fileName: 'hatch.dxf', format: 'DXF' }).layouts[0];
    assert.strictEqual(model.fills.length, 1, 'both rings of one hatch make one fill');
    assert.ok(model.fills[0].rings && model.fills[0].rings.length === 2, 'the fill keeps two rings (outer + island)');

    // Model: a long line, a circle crossing the frame, a text outside. Paper: one viewport 100 x 50 at (50, 25), scale 1.
    const vpDb = {
      entities: [
        { type: 'LINE', layer: '0', startPoint: { x: -1000, y: 25 }, endPoint: { x: 1000, y: 25 } },
        { type: 'CIRCLE', layer: '0', center: { x: 100, y: 25 }, radius: 10 },
        { type: 'TEXT', layer: '0', startPoint: { x: 500, y: 25 }, textHeight: 2, text: 'FAR' }
      ],
      tables: { BLOCK_RECORD: { entries: [{ name: '*Paper_Space', entities: [
        { type: 'VIEWPORT', layer: '0', viewportId: 2, status: 1, width: 100, height: 50, viewHeight: 50,
          viewportCenter: { x: 50, y: 25 }, displayCenter: { x: 50, y: 25 } }
      ] }] } }
    };
    const set = CadGeometry.buildSceneSet(vpDb, { fileName: 'vp.dwg', format: 'DWG' });
    const paper = set.layouts[1];
    assert.ok(paper, 'paper layout exists');
    let minX = Infinity, maxX = -Infinity;
    for (let i = 0; i < paper.segCount; i++) {
      const j = i * 4;
      minX = Math.min(minX, paper.segCoords[j], paper.segCoords[j + 2]);
      maxX = Math.max(maxX, paper.segCoords[j], paper.segCoords[j + 2]);
    }
    assert.ok(minX >= -1e-6 && maxX <= 100 + 1e-6, `model space must stay inside the viewport frame, got x ${minX}..${maxX}`);
    assert.strictEqual(paper.circCount, 0, 'a circle crossing the frame is drawn as clipped segments');
    assert.ok(!paper.texts.some((t) => t.text === 'FAR'), 'text outside the viewport is not shown');
  });

  // Test 7: one far-away object does not squeeze the spatial grid
  await runTest('7. Spatial grid ignores far-away outliers', async () => {
    const ents = [];
    for (let i = 0; i < 400; i++) ents.push({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0 }, endPoint: { x: i, y: 100 } });
    ents.push({ type: 'LINE', layer: '0', startPoint: { x: 1e6, y: 1e6 }, endPoint: { x: 1e6 + 1, y: 1e6 } });
    const lay = CadGeometry.buildSceneSet({ entities: ents }, { fileName: 'o.dxf', format: 'DXF' }).layouts[0];
    const grid = CadGeometry.buildSpatialIndex(lay);
    const cellW = 1 / grid.invX;
    assert.ok(cellW < 20, `grid cells must fit the drawing, got cell width ${cellW}`);
    let total = 0;
    for (const b of grid.segBuckets) if (b) total += b.length;
    assert.ok(total + grid.largeSegs.length >= 401, 'every segment is still indexed (outlier in an edge cell)');
  });

  // Test 8: hatch edges — elliptic arc and spline are kept; a seed point does not move the last arc
  await runTest('8. Hatch ellipse / spline edges and seed point', async () => {
    const dxf = [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'HATCH', '8', 'H', '70', '1', '91', '1',
      '92', '1', '93', '3',
      '72', '1', '10', '0', '20', '0', '11', '10', '21', '0',
      '72', '3', '10', '10', '20', '5', '11', '0', '21', '-5', '40', '0.5', '50', '0', '51', '180', '73', '1',
      '72', '2', '10', '5', '20', '5', '40', '5', '50', '90', '51', '270', '73', '1',
      '97', '0',
      '75', '0', '76', '1', '98', '1', '10', '999', '20', '999',
      '0', 'ENDSEC', '0', 'EOF'
    ].join('\n');
    const db = DxfParser.parseDxfString(dxf);
    const h = db.entities.find((e) => e.type === 'HATCH');
    const edges = h.boundaryPaths[0].edges;
    assert.strictEqual(edges.length, 3);
    assert.strictEqual(edges[1].type, 3);
    assert.strictEqual(edges[2].center.x, 5, 'the seed point must not overwrite the arc centre');
    const model = CadGeometry.buildSceneSet(db, { fileName: 'e.dxf', format: 'DXF' }).layouts[0];
    assert.strictEqual(model.fills.length, 1);
    assert.ok(model.fills[0].pts.length / 2 > 20, 'ellipse + arc are tessellated');
    const xs = []; for (let i = 0; i < model.fills[0].pts.length; i += 2) xs.push(model.fills[0].pts[i]);
    assert.ok(Math.max(...xs) < 20, 'no point from the seed (999)');
  });

  console.log(`\nSummary: ${passed}/${passed + failed} tests passed.`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
