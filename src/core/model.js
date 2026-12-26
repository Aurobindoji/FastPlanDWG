// FastPlanDWG: the drawing model that both readers produce and the scene builder consumes.
// SPDX-License-Identifier: GPL-3.0-or-later
//
// model = {
//   format: 'DWG' | 'DXF', version: 'AC1027', insUnits: 6,
//   layers:   [{ name, aci, rgb | null, off, frozen, lineType, handle }],
//   blocks:   Map(lower-case name -> { name, handle, base, entities }),
//   byHandle: Map(handle -> the same block),
//   entities: [model space], papers: [{ name, entities }]
// }

export function createModel(format) {
  return {
    format, version: '', codepage: '', insUnits: 0,
    layers: [], blocks: new Map(), byHandle: new Map(), entities: [], papers: []
  };
}

export function addBlock(model, block) {
  if (block.name) model.blocks.set(block.name.toLowerCase(), block);
  if (block.handle) model.byHandle.set(block.handle, block);
}

/** LibreDWG's DwgDatabase -> model. */
export function fromLibreDwg(db, format, version) {
  const model = createModel(format);
  model.version = version || '';
  model.insUnits = Number(db.header?.INSUNITS) || 0;

  for (const l of db.tables?.LAYER?.entries || []) {
    const aci = Math.trunc(Number(l.colorIndex));
    const indexed = Math.abs(aci) > 0 && Math.abs(aci) < 256;
    model.layers.push({
      name: String(l.name || '0'),
      aci: indexed ? Math.abs(aci) : 7,
      // `color` is a filler white whenever the layer has an indexed colour.
      rgb: !indexed && l.color != null ? l.color : null,
      off: l.off === true || aci < 0,
      frozen: l.frozen === true,
      lineType: l.lineType || '',
      handle: String(l.handle || '').toUpperCase()
    });
  }

  const papers = [];
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) {
    if (!b) continue;
    const block = {
      name: String(b.name || ''),
      handle: String(b.handle || '').toUpperCase(),
      base: b.basePoint || { x: 0, y: 0 },
      entities: b.entities || []
    };
    addBlock(model, block);
    const key = block.name.toLowerCase();
    // db.entities mixes model space with every sheet, so the spaces are taken from their blocks.
    if (key === '*model_space') model.entities = block.entities;
    else if (key.startsWith('*paper_space')) papers.push(block);
  }
  if (!model.entities.length && !papers.length) {
    model.entities = (db.entities || []).filter((e) => e.type !== 'ATTRIB' && !e.isInPaperSpace);
  }

  const named = new Map();
  for (const lo of db.objects?.LAYOUT || []) {
    if (lo?.paperSpaceTableId) named.set(String(lo.paperSpaceTableId).toUpperCase(), lo);
  }
  model.papers = papers
    .map((block, i) => {
      const lo = named.get(block.handle);
      return { name: lo?.layoutName || `Layout${i + 1}`, order: Number(lo?.tabOrder) || i + 1, entities: block.entities };
    })
    .sort((a, b) => a.order - b.order);
  return model;
}
