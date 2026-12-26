// FastPlanDWG: the app's screens and buttons.
// SPDX-License-Identifier: GPL-3.0-or-later

import { colorForTheme } from '../core/color.js';
import { formatNumber } from '../core/units.js';
import { attachGestures } from './gestures.js';
import { language, setLanguage, t, translatePage } from './i18n.js';
import { DrawingLoader } from './loader.js';
import { native } from './native.js';
import { Renderer } from './renderer.js';

const $ = (id) => document.getElementById(id);
const on = (id, handler) => $(id).addEventListener('click', handler);
const count = (n) => n.toLocaleString('en-IN');

const MAX_FILE = 256 * 1024 * 1024;
const SNAP_RADIUS = 28;

const RELEASES = {
  'AC1009': 'R12', 'AC1012': 'R13', 'AC1014': 'R14', 'AC1015': '2000', 'AC1018': '2004', 'AC1021': '2007',
  'AC1024': '2010', 'AC1027': '2013', 'AC1032': '2018'
};

const OTHER_APPS = [
  ['pdf', 'FastPlanPDF', 'बड़े इंजीनियरिंग प्लान और सैकड़ों पेजों की PDF के लिए तेज़ व्यूअर।', 'Fast PDF viewer for large engineering plans and long documents.'],
  ['gps', 'GPS Photo Stamp', 'फ़ोटो पर लोकेशन, कोऑर्डिनेट, समय और मौसम की मुहर।', 'Stamps location, coordinates, time and weather on photos.'],
  ['filesetu', 'FileSetu', 'बिना इंटरनेट PC और Android के बीच फ़ाइल ट्रांसफ़र।', 'Offline file transfer between PC and Android.']
];

const renderer = new Renderer($('canvas'));
const loader = new DrawingLoader();
const started = native.start();

let current = null;     // { token, name } of the drawing on screen
let opening = 0;        // number of the newest open request
let recents = [];

/** el('div', { className }, child, 'text', ...) */
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---- messages ----

let toastTimer = 0;
function toast(text, ms = 2600) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), ms);
}

function busy(text) {
  $('busy').hidden = !text;
  if (text) $('busyText').textContent = text;
}

// ---- screens ----

function showHome() {
  current = null;
  renderer.setScene(null);
  closeSearch();
  setMeasuring(false);
  document.body.classList.remove('viewing');
  for (const id of ['topBar', 'dock', 'compass']) $(id).hidden = true;
  refreshRecents();
  $('home').hidden = false;
}

function showViewer() {
  document.body.classList.add('viewing');
  $('home').hidden = true;
  $('topBar').hidden = false;
  $('dock').hidden = false;
  setBarsAway(false);
}

let barsAway = false;
function setBarsAway(away) {
  barsAway = away;
  $('topBar').classList.toggle('away', away);
  $('dock').classList.toggle('away', away);
}

function endSplash() {
  const splash = $('splash');
  if (!splash || splash.classList.contains('gone')) return;
  splash.classList.add('gone');
  setTimeout(() => splash.remove(), 260);
}

// ---- opening ----

const errorText = (err) => t(/^E_/.test(err?.message) ? err.message : 'E_DECODE');

/**
 * `read` returns the file's bytes. The drawing on screen stays until the new one is ready, so a
 * file that cannot be opened changes nothing.
 */
async function openDrawing(name, token, read) {
  const request = ++opening;
  loader.cancel();
  closeDrawer();
  closeSheets();
  busy(t('loading'));
  try {
    const buffer = await read();
    if (request !== opening) return;
    if (buffer.byteLength > MAX_FILE) throw new Error('E_TOO_LARGE');
    const result = await loader.open(buffer, name, (stage, format) => {
      if (request === opening) busy(stage === 'reading' ? t('reading', format) : t(stage));
    });
    if (request !== opening) return;
    present(result, name, token);
  } catch (err) {
    if (request !== opening || err?.message === 'E_CANCELLED') return;
    console.error('open', err?.message, err?.detail || '');
    busy(null);
    toast(errorText(err), 4500);
    if (!current) showHome();
  } finally {
    if (request === opening) endSplash();
  }
}

function present({ scene, cached, ms }, name, token) {
  current = { name, token };
  closeSearch();
  setMeasuring(false);
  showViewer();
  $('title').textContent = name;
  $('format').textContent = scene.meta.format;
  $('format').classList.toggle('dxf', scene.meta.format === 'DXF');
  renderer.setScene(scene);
  const first = scene.layouts.findIndex((l) => !l.empty);   // some files only use a sheet
  if (first > 0) renderer.setLayout(first);
  syncLayers();
  syncLayout();
  syncTurn();
  busy(null);
  if (token) native.opened(token);
  const parts = [t('loaded', count(shapesOf(renderer.layout)), scene.layers.length)];
  if (cached) parts.push(t('fromCopy'));
  toast(scene.meta.truncated ? t('truncated') : parts.join(' • '), scene.meta.truncated ? 5000 : 2600);
  globalThis.fastPlanLastOpen = { cached, ms };
}

const shapesOf = (l) => l.segs.count + l.arcs.count + l.fills.count;

function openFromAndroid(token, name) {
  openDrawing(name, token, async () => {
    const response = await fetch(native.drawingUrl(token)).catch(() => null);
    if (!response?.ok) throw new Error(response?.status === 413 ? 'E_TOO_LARGE' : 'E_UNREADABLE');
    try { return await response.arrayBuffer(); } catch { throw new Error('E_UNREADABLE'); }
  });
}

function pickFile() {
  closeDrawer();
  if (native.available) native.pickFile();
  else { $('fileInput').value = ''; $('fileInput').click(); }
}

$('fileInput').addEventListener('change', (ev) => {
  const [file] = ev.target.files;
  if (file) openDrawing(file.name, null, () => file.arrayBuffer());
});
for (const id of ['heroOpen', 'homeAdd', 'drawerOpen']) on(id, pickFile);
on('heroDemo', () => openDrawing('Demo_Plan.dxf', null, async () => (await import('./demo.js')).demoDrawing()));
on('busyCancel', () => {
  opening++;
  loader.cancel();
  busy(null);
  endSplash();
  if (!current) showHome();
});

// ---- recent files ----

function sizeText(bytes) {
  if (!(bytes > 0)) return '';
  return bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

function refreshRecents() {
  recents = native.recents();
  for (const id of ['homeRecents', 'drawerRecents']) {
    $(id).replaceChildren(...(recents.length ? recents.map(recentRow) : [el('div', { className: 'empty', textContent: t('noRecents') })]));
  }
}

function recentRow({ id, name, size, time }) {
  const dxf = /\.dxf$/i.test(name);
  const date = time ? new Date(time).toLocaleDateString(language() === 'hi' ? 'hi-IN' : 'en-IN') : '';
  const row = el('button', { type: 'button', className: `recent${current?.name === name ? ' on' : ''}` },
    el('i', { className: dxf ? 'dxf' : '', textContent: dxf ? 'DXF' : 'DWG' }),
    el('div', {}, el('strong', { textContent: name }), el('small', { textContent: [sizeText(size), date].filter(Boolean).join(' • ') })));
  row.addEventListener('click', () => { closeDrawer(); native.openRecent(id); });
  return row;
}

// ---- drawer and sheets ----

function openDrawer() {
  refreshRecents();
  $('drawerShade').hidden = false;
  $('drawer').inert = false;
  $('drawer').classList.add('open');
}

function closeDrawer() {
  $('drawerShade').hidden = true;
  $('drawer').inert = true;
  $('drawer').classList.remove('open');
}

on('menu', openDrawer);
on('homeMenu', openDrawer);
on('drawerClose', closeDrawer);
on('drawerShade', closeDrawer);

const sheets = [...document.querySelectorAll('.sheet')];
const openSheet = (id) => { closeDrawer(); $(id).hidden = false; };
function closeSheets() {
  const open = sheets.filter((s) => !s.hidden);
  for (const s of open) s.hidden = true;
  return open.length > 0;
}
for (const sheet of sheets) {
  sheet.addEventListener('click', (ev) => {
    if (ev.target === sheet || ev.target.closest('[data-close]')) sheet.hidden = true;
  });
}

// ---- search ----

let hits = [];
let hitIndex = 0;

function openSearch() {
  setBarsAway(false);
  $('titleRow').hidden = true;
  $('searchRow').hidden = false;
  $('searchInput').focus();
}

function closeSearch() {
  $('titleRow').hidden = false;
  $('searchRow').hidden = true;
  $('searchInput').value = '';
  $('searchInput').blur();
  runSearch();
}

function runSearch() {
  const query = $('searchInput').value;
  hits = renderer.search(query);
  hitIndex = 0;
  if (!query.trim()) { $('searchCount').textContent = ''; renderer.showHit(null); } else if (!hits.length) {
    $('searchCount').textContent = '0';
    renderer.showHit(null);
    toast(t('noMatch'));
  } else goToHit(0);
}

function goToHit(i) {
  if (!hits.length) return;
  hitIndex = (i + hits.length) % hits.length;
  $('searchCount').textContent = `${hitIndex + 1}/${hits.length}`;
  renderer.showHit(hits[hitIndex]);
}

let searchTimer = 0;
on('searchOpen', openSearch);
on('searchClose', closeSearch);
on('searchNext', () => goToHit(hitIndex + 1));
on('searchPrev', () => goToHit(hitIndex - 1));
$('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 180);
});
$('searchInput').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  $('searchInput').blur();   // makes room for the drawing
  if (hits.length) goToHit(hitIndex + 1);
});

// ---- layers ----

function syncLayers() {
  const total = renderer.visible.length;
  let shown = 0;
  for (const v of renderer.visible) shown += v;
  $('layersSummary').textContent = t('layersOn', shown, total);
  $('layersBadge').hidden = shown === total;
  $('layersBadge').textContent = shown;
}

function listLayers() {
  const { scene } = renderer;
  if (!scene) return;
  const query = $('layerSearch').value.trim().toLocaleLowerCase();
  const rows = [];
  for (const id of scene.layerOrder) {
    const layer = scene.layers[id];
    if (query && !layer.name.toLocaleLowerCase().includes(query)) continue;
    const swatch = el('i', {});
    swatch.style.background = colorForTheme(layer.hex, renderer.dark);
    const row = el('button', { type: 'button', className: 'layer' }, swatch, el('span', { textContent: layer.name }),
      el('small', { textContent: layer.count ? count(layer.count) : '' }), el('u', {}));
    row.dataset.layer = id;
    row.setAttribute('aria-pressed', String(Boolean(renderer.visible[id])));
    rows.push(row);
  }
  $('layerList').replaceChildren(...rows);
  syncLayers();
}

on('toolLayers', () => { $('layerSearch').value = ''; listLayers(); openSheet('layersSheet'); });
$('layerSearch').addEventListener('input', listLayers);
$('layerList').addEventListener('click', (ev) => {
  const row = ev.target.closest('.layer');
  if (!row) return;
  const id = Number(row.dataset.layer);
  renderer.setLayerVisible(id, !renderer.visible[id]);
  row.setAttribute('aria-pressed', String(Boolean(renderer.visible[id])));
  syncLayers();
});
on('layersAllOn', () => { renderer.setAllLayersVisible(true); listLayers(); });
on('layersAllOff', () => { renderer.setAllLayersVisible(false); listLayers(); });

// ---- layouts ----

function syncLayout() {
  $('layoutName').textContent = renderer.layout?.name || 'Model';
  $('toolLayout').classList.toggle('on', renderer.layoutIndex > 0);
}

on('toolLayout', () => {
  $('layoutList').replaceChildren(...renderer.scene.layouts.map((layout, i) => {
    const row = el('button', { type: 'button', className: `layout${i === renderer.layoutIndex ? ' on' : ''}` },
      el('strong', { textContent: layout.name }), el('small', { textContent: t('layoutSize', count(shapesOf(layout)), count(layout.texts.count)) }));
    row.addEventListener('click', () => {
      renderer.setLayout(i);
      closeSheets();
      syncLayout();
      syncMeasure();
      if (!$('searchRow').hidden) runSearch();
    });
    return row;
  }));
  openSheet('layoutSheet');
});

// ---- measuring ----

function setMeasuring(active) {
  const m = renderer.measure;
  m.active = active;
  m.points = [];
  m.hover = null;
  $('measureBar').hidden = !active;
  $('toolMeasure').classList.toggle('on', active);
  if (active) setBarsAway(false);
  syncMeasure();
}

function syncMeasure() {
  const m = renderer.measure;
  $('modeDistance').classList.toggle('on', m.mode === 'dist');
  $('modeArea').classList.toggle('on', m.mode === 'area');
  $('modeSnap').classList.toggle('on', m.snap);
  const s = renderer.measured();
  let text;
  if (m.mode === 'dist') text = s.count < 2 ? t('measureHint') : t('distanceIs', formatNumber(s.length), s.count > 2 ? formatNumber(s.last) : '', s.unit);
  else text = s.count < 3 ? t('areaHint') : t('areaIs', formatNumber(s.area), formatNumber(s.perimeter), s.unit);
  $('measureValue').textContent = text;
  renderer.draw();
}

on('toolMeasure', () => setMeasuring(!renderer.measure.active));
on('measureClose', () => setMeasuring(false));
on('measureClear', () => { renderer.measure.points = []; syncMeasure(); });
on('measureUndo', () => { renderer.measure.points.pop(); syncMeasure(); });
on('modeDistance', () => { renderer.measure.mode = 'dist'; syncMeasure(); });
on('modeArea', () => { renderer.measure.mode = 'area'; syncMeasure(); });
on('modeSnap', () => { renderer.measure.snap = !renderer.measure.snap; renderer.measure.hover = null; syncMeasure(); });
$('measureUnit').addEventListener('change', (ev) => { renderer.measure.unit = ev.target.value; syncMeasure(); });

// ---- theme, fit, rotation ----

function syncTheme() {
  $('themeName').textContent = t(renderer.dark ? 'paper' : 'dark');   // what a tap switches to
  $('themeIcon').setAttribute('href', renderer.dark ? '#i-sun' : '#i-moon');
}

function syncTurn() {
  const deg = renderer.degrees;
  $('turnValue').textContent = $('compassValue').textContent = `${deg}°`;
  $('turnSlider').value = deg;
  $('needle').style.transform = `rotate(${deg}deg)`;
  $('compass').hidden = !current || deg === 0;
}

function turnTo(deg) {
  renderer.setDegrees(deg);
  syncTurn();
}

on('toolTheme', () => { renderer.setTheme(!renderer.dark); syncTheme(); });
on('toolFit', () => renderer.fit());
on('compass', () => turnTo(0));
for (const button of document.querySelectorAll('[data-turn]')) {
  button.addEventListener('click', () => turnTo(button.dataset.turn === '0' ? 0 : renderer.degrees + Number(button.dataset.turn)));
}
$('turnSlider').addEventListener('input', (ev) => { renderer.setMoving(true); turnTo(ev.target.value); });
$('turnSlider').addEventListener('change', () => renderer.setMoving(false));

// ---- info, share, about ----

on('drawerInfo', () => {
  const { meta, layers, layouts } = renderer.scene;
  const release = RELEASES[meta.version];
  const rows = [
    ['format', meta.format],
    ['version', release ? `${release} (${meta.version})` : meta.version || '–'],
    ['drawingUnit', meta.unitToMeters ? meta.unitLabel : t('unitUnknown')],
    ['layerCount', count(layers.length)],
    ['blockCount', count(meta.blockCount)],
    ['shapes', count(shapesOf(renderer.layout))],
    ['texts', count(renderer.layout.texts.count)],
    ['layoutCount', count(layouts.length)]
  ];
  $('infoList').replaceChildren(...rows.map(([key, value]) => el('div', {}, el('dt', { textContent: t(key) }), el('dd', { textContent: value }))));
  openSheet('infoSheet');
});

on('shareOpen', () => {
  $('shareDrawing').hidden = !(native.available && current?.token);
  openSheet('shareSheet');
});
on('shareDrawing', () => { closeSheets(); if (current?.token) native.shareDrawing(current.token); });
on('shareApk', () => { closeSheets(); native.shareApp(); });
on('drawerShare', () => { closeDrawer(); native.shareApp(); });
on('drawerAbout', () => {
  $('otherApps').replaceChildren(...OTHER_APPS.map(([link, name, hi, en]) => {
    const row = el('button', { type: 'button', className: 'other' }, el('strong', { textContent: name }), el('small', { textContent: language() === 'hi' ? hi : en }));
    row.addEventListener('click', () => native.openLink(link));
    return row;
  }));
  openSheet('aboutSheet');
});

// ---- app update ----

function showUpdate(text, { percent = null, button = '' } = {}) {
  $('updateText').textContent = text;
  $('updateProgress').hidden = percent === null;
  if (percent !== null) $('updateProgress').value = percent;
  $('updateInstall').hidden = !button;
  $('updateInstall').disabled = false;
  if (button) $('updateInstall').textContent = t(button);
}

/** Positive when version a is newer than b. */
export function compareVersions(a, b) {
  const parts = (v) => String(v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  }
  return 0;
}

on('drawerUpdate', () => {
  openSheet('updateSheet');
  showUpdate(t(native.available ? 'updateChecking' : 'updateAndroidOnly'));
  native.checkUpdate();
});
on('updateInstall', () => {
  if (!native.installUpdate()) return;
  showUpdate(t('updateDownload'), { percent: 0, button: 'updateNow' });
  $('updateInstall').disabled = true;
});

function updateFound({ ok, tag, installable }) {
  if (!ok) showUpdate(t('updateError'));
  else if (compareVersions(tag, started.version) <= 0) showUpdate(t('updateNone', started.version));
  else if (installable) showUpdate(t('updateNew', started.version, tag), { button: 'updateNow' });
  else showUpdate(t('updateUnsafe', tag));
}

function updateStep({ step, percent }) {
  $('updateSheet').hidden = false;
  if (step === 'download') {
    showUpdate(t('updateDownload'), { percent: percent || 0, button: 'updateNow' });
    $('updateInstall').disabled = true;
  } else if (step === 'verify') showUpdate(t('updateVerify'), { percent: 100 });
  else if (step === 'permission') showUpdate(t('updatePermission'));
  else if (step === 'installer') showUpdate(t('updateInstaller'), { button: 'updateNow' });
  else if (step === 'denied') showUpdate(t('updateDenied'), { button: 'retry' });
  else if (step === 'rejected') showUpdate(t('updateRejected'));
  else showUpdate(t('updateFailed'), { button: 'retry' });
}

// ---- language ----

function chooseLanguage(next) {
  setLanguage(next);
  translatePage();
  $('langHi').classList.toggle('on', next === 'hi');
  $('langEn').classList.toggle('on', next === 'en');
  $('homeLang').textContent = next === 'hi' ? 'EN' : 'हिन्दी';
  syncTheme();
  refreshRecents();
  if (current) { syncLayers(); syncMeasure(); }
}
on('langHi', () => chooseLanguage('hi'));
on('langEn', () => chooseLanguage('en'));
on('homeLang', () => chooseLanguage(language() === 'hi' ? 'en' : 'hi'));

// ---- canvas ----

const snapAt = (x, y) => (renderer.measure.snap ? renderer.snapAt(x, y, SNAP_RADIUS) : null);

attachGestures($('canvas'), renderer, {
  tapsAreSingle: () => renderer.measure.active,
  tap(x, y) {
    if (!renderer.layout) return;
    if (renderer.measure.active) {
      const hit = snapAt(x, y);
      renderer.measure.hover = hit;
      renderer.measure.points.push(hit || renderer.toWorld(x, y));
      syncMeasure();
    } else if ($('searchRow').hidden) setBarsAway(!barsAway);
  },
  hover(x, y) {
    if (!renderer.measure.active) return;
    renderer.measure.hover = snapAt(x, y);
    renderer.draw();
  },
  turned: syncTurn
});

const fillScreen = () => renderer.resize(innerWidth, innerHeight);
addEventListener('resize', fillScreen);

// ---- Android's Back: closes what is on top, then the drawing, then leaves the app ----

function goBack() {
  if (closeSheets()) return true;
  if ($('drawer').classList.contains('open')) { closeDrawer(); return true; }
  if (!$('busy').hidden) { $('busyCancel').click(); return true; }
  if (!$('searchRow').hidden) { closeSearch(); return true; }
  if (renderer.measure.active) { setMeasuring(false); return true; }
  if (current) { showHome(); return true; }
  return false;
}

// ---- start ----

fillScreen();
for (const node of document.querySelectorAll('.app-version')) node.textContent = started.version ? `v${started.version}` : '';
chooseLanguage(language());
if (started.openedWithFile) busy(t('loading'));
else {
  showHome();
  setTimeout(endSplash, 450);
}
native.listen({
  open: openFromAndroid,
  openFailed() {
    busy(null);
    endSplash();
    toast(t('E_UNREADABLE'), 4500);
    if (!current) showHome();
  },
  updateFound,
  updateStep,
  back: goBack
});
// The first DWG then opens without waiting for the engine to compile.
setTimeout(() => { if (!current) loader.warm(); }, 900);
