/* FastPlanDWG v1.0.0 — Standalone Mobile CAD Viewer Controller
 * License: GPL-3.0-or-later
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // Full Bilingual Dictionary (Hindi default + English)
  const I18N = {
    hi: {
      heroTitle: 'DWG / DXF ड्रॉइंग खोलें',
      heroSub: 'AutoCAD R13–R2018+ • 100% ऑफ़लाइन • 60 FPS',
      heroOpen: 'फ़ाइल चुनें',
      heroDemo: 'डेमो प्लान देखें',
      recentTitle: 'हाल की फ़ाइलें',
      noRecents: 'अभी कोई हाल की DWG / DXF फ़ाइल नहीं है।\nनई ड्रॉइंग खोलने के लिए ऊपर "फ़ाइल चुनें" या नीचे + बटन दबाएँ।',
      drawerOpen: 'नई DWG / DXF खोलें',
      drawerInfo: 'ड्रॉइंग जानकारी',
      drawerRotate: 'नक्शा घुमाएँ (360°)',
      aboutApp: 'ऐप के बारे में',
      shareApp: 'ऐप शेयर करें',
      shareTitle: 'शेयर करें',
      shareDoc: 'यह ड्रॉइंग शेयर करें',
      shareAppApk: 'FastPlanDWG ऐप (APK) शेयर करें',
      shareCancel: 'रद्द करें',
      aboutDesc: 'हल्का 60 FPS ऑफ़लाइन AutoCAD .dwg व .dxf व्यूअर — लेयर्स, माप (OSNAP), टेक्स्ट सर्च, 360° रोटेशन और डार्क/पेपर थीम के साथ।',
      aboutTrust: '100% ऑफ़लाइन • शून्य ट्रैकिंग • शून्य विज्ञापन',
      otherAppsHdr: 'अन्य ऐप्स भी देखें — पूर्ण ऑफ़लाइन, शून्य ट्रैकिंग, शून्य विज्ञापन',
      checkUpdates: 'अपडेट जाँचें',
      language: 'भाषा',
      searchPh: 'टेक्स्ट / लेबल खोजें…',
      layerSearchPh: 'लेयर खोजें…',
      layers: 'लेयर्स',
      layersTitle: 'लेयर्स (Layers)',
      layersSummary: (on, total) => `${on} / ${total} चालू`,
      allOn: 'सभी चालू',
      allOff: 'सभी बंद',
      measure: 'मापें',
      dist: 'दूरी',
      area: 'क्षेत्रफल',
      snap: 'Snap',
      themeDark: 'डार्क',
      themeLight: 'पेपर',
      fit: 'फ़िट',
      layoutsTitle: 'मॉडल और लेआउट (Layouts)',
      infoTitle: 'ड्रॉइंग जानकारी',
      ok: 'ठीक है',
      close: 'बंद करें',
      downloadApk: 'अपडेट करें',
      updDownloading: 'अपडेट डाउनलोड हो रहा है…',
      updVerifying: 'फ़ाइल की जाँच हो रही है…',
      updInstaller: 'इंस्टॉल स्क्रीन खुल गई है — वहाँ "इंस्टॉल" दबाएँ।',
      updPermission: 'एक बार की अनुमति: खुली स्क्रीन में "Always allow" चुनें (पुराने Android पर "इस स्रोत से अनुमति दें" चालू करें), फिर Back दबाकर लौटें।',
      updDenied: 'अनुमति नहीं मिली, इसलिए अपडेट इंस्टॉल नहीं हुआ। "फिर कोशिश करें" दबाकर "Always allow" चुनें।',
      updFailed: 'अपडेट नहीं हो सका: ',
      updRetry: 'फिर कोशिश करें',
      updTitle: 'ऐप अपडेट',
      updChecking: 'GitHub पर नया अपडेट जाँचा जा रहा है…',
      updLatest: (v) => `आपका ऐप नवीनतम संस्करण (v${v}) पर है।`,
      updAvailable: (cur, latest) => `नया संस्करण ${latest} उपलब्ध है! (मौजूदा: v${cur})`,
      updErr: (e) => `अपडेट जाँचने में समस्या: ${e}`,
      updWebOnly: 'अपडेट जाँच Android APK ऐप में उपलब्ध है।',
      busyWasm: 'LibreDWG इंजन तैयार हो रहा है…',
      busyParsing: (fmt) => `${fmt} ड्रॉइंग पढ़ी जा रही है…`,
      busyBuilding: '60 FPS कैनवास तैयार हो रहा है…',
      busyCached: 'सहेजी हुई ड्रॉइंग खुल रही है…',
      cachedTag: 'सहेजी कॉपी से तुरंत',
      tapToMeasure: 'मापने के लिए कैनवास पर 2+ बिंदु टैप करें',
      tapMoreArea: 'क्षेत्रफल के लिए कम से कम 3 बिंदु चुनें',
      distLabel: (d, seg, u) => `कुल: ${d} ${u}` + (seg ? ` (अंतिम: ${seg} ${u})` : ''),
      areaLabel: (a, p, u) => `क्षेत्रफल: ${a} ${u}² • परिमाप: ${p} ${u}`,
      noSearchMatch: 'कोई मिलान नहीं',
      errOpen: (m) => `फ़ाइल खोलने में त्रुटि: ${m}`,
      loadedToast: (segs, layers) => `लोड हुआ • ${segs.toLocaleString()} सेगमेंट • ${layers} लेयर्स`,
      infoFormat: 'फ़ॉर्मेट',
      infoVersion: 'AutoCAD वर्ज़न',
      infoUnits: 'ड्रॉइंग यूनिट',
      infoLayers: 'कुल लेयर्स',
      infoBlocks: 'कुल ब्लॉक्स',
      infoSegs: 'वेक्टर सेगमेंट्स',
      infoTexts: 'टेक्स्ट / लेबल्स',
      infoLayouts: 'लेआउट्स'
    },
    en: {
      heroTitle: 'Open DWG / DXF Drawing',
      heroSub: 'AutoCAD R13–R2018+ • 100% Offline • 60 FPS',
      heroOpen: 'Pick File',
      heroDemo: 'View Demo Plan',
      recentTitle: 'Recent Files',
      noRecents: 'No recent DWG or DXF files yet.\nTap "Pick File" above or the + button to open a drawing.',
      drawerOpen: 'Open New DWG / DXF',
      drawerInfo: 'Drawing Info',
      drawerRotate: 'Rotate Map (360°)',
      aboutApp: 'About App',
      shareApp: 'Share App',
      shareTitle: 'Share',
      shareDoc: 'Share this drawing',
      shareAppApk: 'Share FastPlanDWG app (APK)',
      shareCancel: 'Cancel',
      aboutDesc: 'Lightweight 60 FPS offline AutoCAD .dwg & .dxf viewer with layers, OSNAP measure, text search, 360° rotation, and Dark/Paper themes.',
      aboutTrust: 'Full Offline • Zero Telemetry Tracking • Zero Ads',
      otherAppsHdr: 'Check out other apps — Full Offline, Zero Telemetry Tracking, Zero Ads',
      checkUpdates: 'Check for Updates',
      language: 'Language',
      searchPh: 'Search text / labels…',
      layerSearchPh: 'Filter layers…',
      layers: 'Layers',
      layersTitle: 'Layers',
      layersSummary: (on, total) => `${on} / ${total} ON`,
      allOn: 'All ON',
      allOff: 'All OFF',
      measure: 'Measure',
      dist: 'Dist',
      area: 'Area',
      snap: 'Snap',
      themeDark: 'Dark',
      themeLight: 'Paper',
      fit: 'Fit',
      layoutsTitle: 'Model & Paper Layouts',
      infoTitle: 'Drawing Info',
      ok: 'OK',
      close: 'Close',
      downloadApk: 'Update now',
      updDownloading: 'Downloading update…',
      updVerifying: 'Checking the file…',
      updInstaller: 'Install screen opened — tap "Install" there.',
      updPermission: 'One-time permission: choose "Always allow" on the opened screen (older Android: turn on "Allow from this source"), then press Back.',
      updDenied: 'Permission not given, so the update was not installed. Tap "Try again" and choose "Always allow".',
      updFailed: 'Update failed: ',
      updRetry: 'Try again',
      updTitle: 'App Update',
      updChecking: 'Checking GitHub for the latest release…',
      updLatest: (v) => `You are already on the latest version (v${v}).`,
      updAvailable: (cur, latest) => `New version ${latest} is available! (Current: v${cur})`,
      updErr: (e) => `Update check failed: ${e}`,
      updWebOnly: 'Update check is available inside the Android APK.',
      busyWasm: 'Initializing LibreDWG engine…',
      busyParsing: (fmt) => `Parsing ${fmt} drawing…`,
      busyBuilding: 'Building 60 FPS spatial scene…',
      busyCached: 'Opening saved drawing…',
      cachedTag: 'instant from saved copy',
      tapToMeasure: 'Tap 2+ points on canvas to measure',
      tapMoreArea: 'Pick at least 3 points for area',
      distLabel: (d, seg, u) => `Total: ${d} ${u}` + (seg ? ` (Last: ${seg} ${u})` : ''),
      areaLabel: (a, p, u) => `Area: ${a} ${u}² • Perim: ${p} ${u}`,
      noSearchMatch: 'No matches',
      errOpen: (m) => `Failed to open file: ${m}`,
      loadedToast: (segs, layers) => `Loaded • ${segs.toLocaleString()} segments • ${layers} layers`,
      infoFormat: 'Format',
      infoVersion: 'AutoCAD Version',
      infoUnits: 'Drawing Units',
      infoLayers: 'Total Layers',
      infoBlocks: 'Total Blocks',
      infoSegs: 'Vector Segments',
      infoTexts: 'Texts / Labels',
      infoLayouts: 'Layouts'
    }
  };

  let lang = localStorage.getItem('fp_dwg_lang') || 'hi';
  if (lang !== 'hi' && lang !== 'en') lang = 'hi';
  const t = (key, ...args) => {
    const val = (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
    return typeof val === 'function' ? val(...args) : val;
  };

  const bridge = window.FastPlanDwgAndroid || null;
  const renderer = new window.CadRenderer($('mCanvas'));

  let currentFileId = null;
  let currentFileName = '';
  let chromeHidden = false;
  let splashDone = false;
  let hasOpenedDoc = false;
  let latestUpdateDownloadUrl = '';

  // Search state
  let searchHits = [];
  let searchIdx = -1;

  // Toast helper
  let toastTimer = null;
  function showToast(msg) {
    const el = $('mToast');
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function setBusy(show, text) {
    const el = $('mBusy');
    if (show) {
      $('mBusyText').textContent = text || t('busyBuilding');
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }

  function formatBytes(b) {
    const n = Number(b) || 0;
    if (n <= 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatNum(v) {
    if (!Number.isFinite(v)) return '0';
    if (Math.abs(v) >= 1000) return v.toFixed(1);
    if (Math.abs(v) >= 10) return v.toFixed(2);
    return v.toFixed(3);
  }

  function applyLanguage() {
    document.documentElement.lang = lang;
    localStorage.setItem('fp_dwg_lang', lang);
    $('mHeroTitle').textContent = t('heroTitle');
    $('mHeroSub').textContent = t('heroSub');
    $('mHeroOpenLbl').textContent = t('heroOpen');
    $('mHeroDemoLbl').textContent = t('heroDemo');
    $('mHomeSecTitle').textContent = t('recentTitle');
    $('mDrawerOpenLbl').textContent = t('drawerOpen');
    $('mDrawerInfoLbl').textContent = t('drawerInfo');
    $('mDrawerRotLbl').textContent = t('drawerRotate');
    $('mDrawerSecTitle').textContent = t('recentTitle');
    $('mAboutLbl').textContent = t('aboutApp');
    $('mShareAppLbl').textContent = t('shareApp');
    $('mShareTitle').textContent = t('shareTitle');
    $('mShareDocLbl').textContent = t('shareDoc');
    $('mShareAppSheetLbl').textContent = t('shareAppApk');
    $('mShareCancel').textContent = t('shareCancel');
    $('mAboutDesc').textContent = t('aboutDesc');
    $('mAboutTrust').textContent = t('aboutTrust');
    $('mOtherAppsHdr').textContent = t('otherAppsHdr');
    $('mAboutClose').textContent = t('close');
    $('mUpdateLbl').textContent = t('checkUpdates');
    $('mLangLabel').textContent = t('language');
    $('mSearchInput').placeholder = t('searchPh');
    $('mLayerSearch').placeholder = t('layerSearchPh');
    $('mLblLayers').textContent = t('layers');
    $('mLayersTitle').textContent = t('layersTitle');
    $('mBtnLayersAllOn').textContent = t('allOn');
    $('mBtnLayersAllOff').textContent = t('allOff');
    $('mLblMeasure').textContent = t('measure');
    $('mBtnMeasDist').textContent = t('dist');
    $('mBtnMeasArea').textContent = t('area');
    $('mBtnMeasSnap').textContent = t('snap');
    syncThemeButton();
    $('mLblFit').textContent = t('fit');
    $('mLayoutSheetTitle').textContent = t('layoutsTitle');
    $('mInfoTitle').textContent = t('infoTitle');
    $('mInfoClose').textContent = t('ok');
    $('mUpdTitle').textContent = t('updTitle');
    $('mUpdClose').textContent = t('close');
    $('mUpdDownload').textContent = t('downloadApk');

    $('mLangHi').classList.toggle('active', lang === 'hi');
    $('mLangEn').classList.toggle('active', lang === 'en');
    $('mHomeLangBtn').textContent = lang === 'hi' ? 'EN' : 'हिन्दी';
    refreshRecentsUI();
    updateMeasureHud();
    if (!$('mLayersSheet').classList.contains('hidden')) renderLayersList();
  }

  // =========================================================================
  // Splash Screen Control (1.6s cinematic animation, never flashes Home on Open With)
  // =========================================================================
  function dismissSplash() {
    if (splashDone) return;
    splashDone = true;
    const sp = $('mSplash');
    sp.classList.add('fade-out');
    setTimeout(() => sp.classList.add('hidden'), 460);
    if (!hasOpenedDoc) {
      const launchedWithFile = bridge && typeof bridge.wasLaunchedWithFile === 'function' && bridge.wasLaunchedWithFile();
      if (!launchedWithFile) {
        $('mHome').classList.remove('hidden');
      }
    }
  }
  $('mSplash').addEventListener('click', dismissSplash);
  setTimeout(dismissSplash, 1650);

  // =========================================================================
  // Chrome Visibility (Auto-hide top bar + bottom dock on clean canvas tap)
  // =========================================================================
  function setChromeHidden(hide) {
    chromeHidden = !!hide;
    $('mTopBar').classList.toggle('chrome-hidden', chromeHidden);
    $('mBottomDock').classList.toggle('chrome-hidden', chromeHidden);
  }

  function showViewerUI() {
    hasOpenedDoc = true;
    $('mHome').classList.add('hidden');
    $('mTopBar').classList.remove('hidden');
    $('mBottomDock').classList.remove('hidden');
    $('mBtnDrawerInfo').classList.remove('hidden');
    $('mDrawerRotateCard').classList.remove('hidden');
    setChromeHidden(false);
  }

  // =========================================================================
  // Opening DWG / DXF Drawings (Android Stream, File Input, or Built-in Demo)
  // =========================================================================
  // Every open gets a token; a parse that finishes after another file was opened (or after Back
  // to Home) is thrown away instead of replacing what is on screen
  let loadSeq = 0;

  async function loadArrayBuffer(buffer, fileName, fileId, token) {
    const tok = token || ++loadSeq;
    if (tok !== loadSeq) return;
    currentFileId = fileId || null;
    currentFileName = fileName || 'Drawing.dwg';
    showViewerUI();
    closeDrawer();
    closeSearch();
    setMeasureActive(false);

    $('mDocTitle').textContent = currentFileName;
    const isDxf = /\.dxf$/i.test(currentFileName);
    const fmtEl = $('mFmtTag');
    fmtEl.textContent = isDxf ? 'DXF' : 'DWG';
    fmtEl.classList.toggle('dxf', isDxf);

    setBusy(true, isDxf ? t('busyParsing', 'DXF') : t('busyWasm'));

    try {
      // Same file opened before? Use its saved scene and skip the slow LibreDWG convert step.
      // (Hash first: the buffer is handed over to the parsing worker afterwards.)
      const cache = window.SceneCache;
      const appVer = (bridge && typeof bridge.getAppVersion === 'function') ? bridge.getAppVersion() : 'web';
      const cacheKey = cache ? await cache.keyFor(buffer, appVer) : null;
      if (tok !== loadSeq) return;
      let scene = cacheKey ? await cache.get(cacheKey) : null;
      if (tok !== loadSeq) return;
      const fromCache = Boolean(scene);
      if (scene) {
        setBusy(true, t('busyCached'));
        scene.meta = Object.assign({}, scene.meta, { fileName: currentFileName });
      } else {
        scene = await window.DwgLoader.parseDrawing(buffer, currentFileName, (stage, fmt) => {
          if (tok !== loadSeq) return;
          if (stage === 'wasm') setBusy(true, t('busyWasm'));
          else if (stage === 'parsing') setBusy(true, t('busyParsing', fmt || 'DWG'));
          else if (stage === 'building') setBusy(true, t('busyBuilding'));
        });
        if (tok !== loadSeq) return;
        // Store before the viewer changes anything in the scene (put resolves once IndexedDB has its copy)
        if (cacheKey) { try { await cache.put(cacheKey, scene); } catch (_) {} }
        if (tok !== loadSeq) return;
      }
      window.__fpDwgLastOpen = { fromCache, ms: 0 };

      fmtEl.textContent = scene.meta.format;
      fmtEl.classList.toggle('dxf', scene.meta.format === 'DXF');

      renderer.resize(window.innerWidth, window.innerHeight);
      renderer.setScene(scene);
      syncRotationUI();
      updateLayersBadge();
      updateLayoutButton();
      refreshRecentsUI();

      setBusy(false);
      showToast(t('loadedToast', renderer.layout.segCount, scene.layers.length) + (fromCache ? ` • ${t('cachedTag')}` : ''));
    } catch (err) {
      if (tok !== loadSeq) return;
      setBusy(false);
      showToast(t('errOpen', (err && err.message) ? err.message : String(err)));
    }
  }

  // Android Native Hook: called by MainActivity when user picks or opens a DWG/DXF
  window.__fpDwgOpenAndroidFile = async function (fileId, fileName) {
    const tok = ++loadSeq;
    try {
      showViewerUI();
      setBusy(true, t('busyParsing', /\.dxf$/i.test(fileName) ? 'DXF' : 'DWG'));
      const resp = await fetch(`/dwg/${encodeURIComponent(fileId)}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      if (tok !== loadSeq) return;
      await loadArrayBuffer(buf, fileName, fileId, tok);
    } catch (err) {
      if (tok !== loadSeq) return;
      setBusy(false);
      showToast(t('errOpen', (err && err.message) ? err.message : String(err)));
    }
  };

  function triggerPickFile() {
    closeDrawer();
    if (bridge && typeof bridge.pickFile === 'function') {
      bridge.pickFile();
    } else {
      $('mFileInput').value = '';
      $('mFileInput').click();
    }
  }

  $('mFileInput').addEventListener('change', async (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    await loadArrayBuffer(buf, f.name, null);
  });

  // Built-in Realistic Civil Engineering Demo DXF (for instant offline testing)
  function buildDemoCivilDxf() {
    const out = [
      '0', 'SECTION', '2', 'HEADER',
      '9', '$ACADVER', '1', 'AC1027',
      '9', '$INSUNITS', '70', '6',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES',
      '0', 'TABLE', '2', 'LAYER',
      '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS',
      '0', 'LAYER', '2', 'ROAD_EDGE', '70', '0', '62', '8', '6', 'CONTINUOUS',
      '0', 'LAYER', '2', 'ROAD_CENTER', '70', '0', '62', '2', '6', 'CENTER',
      '0', 'LAYER', '2', 'WATER_MAIN_DI200', '70', '0', '62', '4', '6', 'CONTINUOUS',
      '0', 'LAYER', '2', 'DIST_HDPE_110', '70', '0', '62', '5', '6', 'CONTINUOUS',
      '0', 'LAYER', '2', 'OHT_ESR', '70', '0', '62', '1', '6', 'CONTINUOUS',
      '0', 'LAYER', '2', 'LABELS', '70', '0', '62', '3', '6', 'CONTINUOUS',
      '0', 'LAYER', '2', 'ZONE_BOUNDARY', '70', '0', '62', '6', '6', 'DASHED',
      '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '2', 'VALVE_SYM', '70', '0', '10', '0', '20', '0', '30', '0',
      '0', 'LINE', '8', '0', '10', '-1.2', '20', '-0.8', '11', '1.2', '21', '0.8',
      '0', 'LINE', '8', '0', '10', '-1.2', '20', '0.8', '11', '1.2', '21', '-0.8',
      '0', 'LINE', '8', '0', '10', '-1.2', '20', '-0.8', '11', '-1.2', '21', '0.8',
      '0', 'LINE', '8', '0', '10', '1.2', '20', '-0.8', '11', '1.2', '21', '0.8',
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES'
    ];
    const line = (lay, x1, y1, x2, y2) => out.push('0', 'LINE', '8', lay, '10', x1, '20', y1, '11', x2, '21', y2);
    const circ = (lay, cx, cy, r) => out.push('0', 'CIRCLE', '8', lay, '10', cx, '20', cy, '40', r);
    const txt = (lay, x, y, h, s, rot = 0) => out.push('0', 'TEXT', '8', lay, '10', x, '20', y, '40', h, '50', rot, '1', s);
    const ins = (lay, name, x, y, rot = 0) => out.push('0', 'INSERT', '8', lay, '2', name, '10', x, '20', y, '41', '1', '42', '1', '50', rot);

    // Outer Zone Boundary (120m x 80m)
    out.push('0', 'LWPOLYLINE', '8', 'ZONE_BOUNDARY', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '120', '20', '0', '10', '120', '20', '80', '10', '0', '20', '80');

    // Main horizontal & vertical roads
    line('ROAD_EDGE', 0, 35, 120, 35);
    line('ROAD_EDGE', 0, 45, 120, 45);
    line('ROAD_CENTER', 0, 40, 120, 40);
    line('ROAD_EDGE', 55, 0, 55, 80);
    line('ROAD_EDGE', 65, 0, 65, 80);
    line('ROAD_CENTER', 60, 0, 60, 80);

    // DI-200 Trunk Main
    out.push('0', 'LWPOLYLINE', '8', 'WATER_MAIN_DI200', '90', '4', '70', '0', '43', '0.45',
      '10', '18', '20', '62', '10', '18', '20', '38', '10', '62', '20', '38', '10', '114', '20', '38');
    // HDPE-110 Distribution Loop
    out.push('0', 'LWPOLYLINE', '8', 'DIST_HDPE_110', '90', '5', '70', '1',
      '10', '18', '20', '14', '10', '106', '20', '14', '10', '106', '20', '66', '10', '62', '20', '66', '10', '62', '20', '14');
    line('DIST_HDPE_110', 18, 38, 18, 14);

    // OHT / ESR Circular Staging & Container
    circ('OHT_ESR', 18, 62, 7.5);
    circ('OHT_ESR', 18, 62, 5.2);
    out.push('0', 'ARC', '8', 'OHT_ESR', '10', 18, '20', 62, '40', 9.2, '50', 20, '51', 160);

    // Valves (Block Inserts)
    ins('WATER_MAIN_DI200', 'VALVE_SYM', 40, 38, 0);
    ins('WATER_MAIN_DI200', 'VALVE_SYM', 86, 38, 0);
    ins('DIST_HDPE_110', 'VALVE_SYM', 62, 24, 90);

    // Labels (searchable!)
    txt('OHT_ESR', 8, 72.5, 2.6, 'OHT-1 (900 KL / 20m)');
    txt('LABELS', 28, 41.2, 2.1, 'DI-200 K-9 L=44.0m');
    txt('LABELS', 76, 41.2, 2.1, 'DI-150 K-9 L=52.0m');
    txt('LABELS', 24, 15.6, 1.9, 'HDPE-110 PN6 L=88.0m');
    txt('LABELS', 64, 52, 1.9, 'J-12 GL:102.45m');
    txt('LABELS', 107.5, 67, 1.9, 'J-18 GL:101.80m');
    txt('LABELS', 4, 3, 2.4, 'ZONE-1 DISTRIBUTION PLAN (DEMO)');

    // Paper Space Layout Title Sheet
    out.push('0', 'LWPOLYLINE', '8', '0', '67', '1', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '297', '20', '0', '10', '297', '20', '210', '10', '0', '20', '210');
    out.push('0', 'TEXT', '8', 'LABELS', '67', '1', '10', '20', '20', '185', '40', '8', '1', 'A4 SHEET — ZONE-1 PLAN');
    out.push('0', 'TEXT', '8', '0', '67', '1', '10', '20', '20', '20', '40', '5', '1', 'SCALE 1:1000   UNITS: METERS');

    out.push('0', 'ENDSEC', '0', 'EOF');
    return new TextEncoder().encode(out.join('\n')).buffer;
  }

  $('mBtnDemoPlan').addEventListener('click', () => {
    const buf = buildDemoCivilDxf();
    loadArrayBuffer(buf, 'Zone1_Demo_Plan.dxf', null);
  });

  // =========================================================================
  // Recent Files (Android SharedPreferences)
  // =========================================================================
  function getRecents() {
    if (!bridge || typeof bridge.getRecentFiles !== 'function') return [];
    try {
      const arr = JSON.parse(bridge.getRecentFiles() || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function renderRecentContainer(container, items) {
    container.innerHTML = '';
    if (!items.length) {
      const hint = document.createElement('div');
      hint.className = 'm-empty-hint';
      hint.style.whiteSpace = 'pre-line';
      hint.textContent = t('noRecents');
      container.appendChild(hint);
      return;
    }
    for (const it of items) {
      const row = document.createElement('div');
      const isDxf = /\.dxf$/i.test(it.name || '');
      row.className = 'm-recent-item' + (it.name === currentFileName ? ' active' : '');
      const badge = document.createElement('div');
      badge.className = 'm-recent-badge' + (isDxf ? ' dxf' : '');
      badge.textContent = isDxf ? 'DXF' : 'DWG';

      const meta = document.createElement('div');
      meta.className = 'm-recent-meta';
      const nm = document.createElement('div');
      nm.className = 'm-recent-name';
      nm.textContent = it.name || 'Drawing.dwg';
      const sub = document.createElement('div');
      sub.className = 'm-recent-sub';
      const sz = formatBytes(it.size);
      const dt = it.ts ? new Date(it.ts).toLocaleDateString() : '';
      sub.textContent = [sz, dt].filter(Boolean).join(' • ');
      meta.appendChild(nm);
      meta.appendChild(sub);

      row.appendChild(badge);
      row.appendChild(meta);
      row.addEventListener('click', () => {
        closeDrawer();
        if (bridge && typeof bridge.openRecentFile === 'function') {
          bridge.openRecentFile(it.uri);
        }
      });
      container.appendChild(row);
    }
  }

  function refreshRecentsUI() {
    const items = getRecents();
    renderRecentContainer($('mHomeRecents'), items);
    renderRecentContainer($('mDrawerRecents'), items);
  }

  // =========================================================================
  // Drawer Control
  // =========================================================================
  function openDrawer() {
    refreshRecentsUI();
    $('mDrawerBackdrop').classList.remove('hidden');
    $('mDrawer').classList.add('open');
    $('mDrawer').setAttribute('aria-hidden', 'false');
  }
  function closeDrawer() {
    $('mDrawer').classList.remove('open');
    $('mDrawer').setAttribute('aria-hidden', 'true');
    $('mDrawerBackdrop').classList.add('hidden');
  }

  $('mBtnMenu').addEventListener('click', openDrawer);
  if ($('mHomeMenu')) $('mHomeMenu').addEventListener('click', openDrawer);
  $('mBtnDrawerClose').addEventListener('click', closeDrawer);
  $('mDrawerBackdrop').addEventListener('click', closeDrawer);
  $('mBtnDrawerOpen').addEventListener('click', triggerPickFile);
  $('mBtnHeroOpen').addEventListener('click', triggerPickFile);
  $('mFabOpen').addEventListener('click', triggerPickFile);

  // =========================================================================
  // Search Tool (TEXT / MTEXT / Block ATTRIB with Auto-Zoom & Radar Pinpoint)
  // =========================================================================
  function openSearch() {
    setChromeHidden(false);
    $('mNormalRow').classList.add('hidden');
    $('mSearchRow').classList.remove('hidden');
    $('mSearchInput').focus();
  }
  function closeSearch() {
    $('mSearchRow').classList.add('hidden');
    $('mNormalRow').classList.remove('hidden');
    $('mSearchInput').value = '';
    $('mSearchCount').textContent = '';
    searchHits = [];
    searchIdx = -1;
    renderer.searchHighlight = null;
    renderer.requestDraw();
  }
  function runSearch(query) {
    const q = String(query || '').trim().toLowerCase();
    searchHits = [];
    searchIdx = -1;
    if (!q || !renderer.layout) {
      $('mSearchCount').textContent = '';
      renderer.searchHighlight = null;
      renderer.requestDraw();
      return;
    }
    const texts = renderer.layout.texts || [];
    for (let i = 0; i < texts.length; i++) {
      const tx = texts[i];
      if (!renderer.layerVis[tx.layerIdx]) continue;
      if (tx.text && tx.text.toLowerCase().includes(q)) {
        searchHits.push(tx);
      }
    }
    if (!searchHits.length) {
      $('mSearchCount').textContent = '0/0';
      renderer.searchHighlight = null;
      renderer.requestDraw();
      showToast(t('noSearchMatch'));
      return;
    }
    focusSearchHit(0);
  }
  function focusSearchHit(idx) {
    if (!searchHits.length) return;
    searchIdx = ((idx % searchHits.length) + searchHits.length) % searchHits.length;
    const hit = searchHits[searchIdx];
    $('mSearchCount').textContent = `${searchIdx + 1}/${searchHits.length}`;
    renderer.searchHighlight = { x: hit.x, y: hit.y, h: hit.h, text: hit.text, startTime: performance.now() };
    const span = Math.max(hit.h * 14, (renderer.layout.viewBounds.maxX - renderer.layout.viewBounds.minX) * 0.04);
    renderer.focusWorldPoint(hit.x, hit.y, span);
  }

  $('mBtnSearch').addEventListener('click', openSearch);
  $('mBtnSearchClose').addEventListener('click', closeSearch);
  $('mBtnSearchClear').addEventListener('click', () => {
    $('mSearchInput').value = '';
    runSearch('');
    $('mSearchInput').focus();
  });
  let searchDebounce = null;
  $('mSearchInput').addEventListener('input', (ev) => {
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => runSearch(ev.target.value), 160);
  });
  $('mSearchInput').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      if (searchHits.length) focusSearchHit(searchIdx + 1);
      else runSearch($('mSearchInput').value);
    }
  });
  $('mBtnSearchNext').addEventListener('click', () => focusSearchHit(searchIdx + 1));
  $('mBtnSearchPrev').addEventListener('click', () => focusSearchHit(searchIdx - 1));

  // Share Button
  // Share button: choose "this drawing" or "the app itself (APK)"
  function shareAppApk() {
    if (bridge && typeof bridge.shareAppApk === 'function') bridge.shareAppApk();
    else showToast('FastPlanDWG');
  }
  function closeShare() { $('mShareSheet').classList.add('hidden'); }
  $('mBtnShare').addEventListener('click', () => {
    $('mShareDoc').classList.toggle('hidden', !(currentFileId && bridge && typeof bridge.shareFile === 'function'));
    $('mShareSheet').classList.remove('hidden');
  });
  $('mShareDoc').addEventListener('click', () => {
    closeShare();
    if (bridge && typeof bridge.shareFile === 'function' && currentFileId) {
      bridge.shareFile(currentFileId, currentFileName);
    } else {
      showToast(currentFileName || 'FastPlanDWG');
    }
  });
  $('mShareApp').addEventListener('click', () => { closeShare(); shareAppApk(); });
  $('mShareCancel').addEventListener('click', closeShare);
  $('mShareSheet').addEventListener('click', (ev) => { if (ev.target === $('mShareSheet')) closeShare(); });
  $('mBtnShareApp').addEventListener('click', () => { closeDrawer(); shareAppApk(); });

  // =========================================================================
  // Layers Bottom Sheet
  // =========================================================================
  function updateLayersBadge() {
    if (!renderer.scene) return;
    const total = renderer.scene.layers.length;
    let onCount = 0;
    for (let i = 0; i < total; i++) if (renderer.layerVis[i]) onCount++;
    const badge = $('mLayersBadge');
    if (onCount < total) {
      badge.textContent = `${onCount}`;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
    $('mLayersSummary').textContent = t('layersSummary', onCount, total);
  }

  function renderLayersList() {
    if (!renderer.scene) return;
    const q = ($('mLayerSearch').value || '').trim().toLowerCase();
    const list = $('mLayersList');
    list.innerHTML = '';
    const order = renderer.scene.layerOrder || renderer.scene.layers.map(l => l.id);

    for (const id of order) {
      const lay = renderer.scene.layers[id];
      if (!lay) continue;
      if (q && !lay.name.toLowerCase().includes(q)) continue;
      const isOn = !!renderer.layerVis[id];
      const row = document.createElement('div');
      row.className = 'm-layer-row' + (isOn ? '' : ' off');

      const sw = document.createElement('span');
      sw.className = 'm-layer-swatch';
      sw.style.background = window.CadAci.mapColorForTheme(lay.hex, renderer.isDark);

      const nm = document.createElement('div');
      nm.className = 'm-layer-name';
      nm.textContent = lay.name;

      const cnt = document.createElement('span');
      cnt.className = 'm-layer-cnt';
      cnt.textContent = lay.count > 0 ? String(lay.count) : '';

      const tog = document.createElement('span');
      tog.className = 'm-toggle' + (isOn ? ' on' : '');

      row.appendChild(sw);
      row.appendChild(nm);
      row.appendChild(cnt);
      row.appendChild(tog);
      row.addEventListener('click', () => {
        const next = !renderer.layerVis[id];
        renderer.setLayerVisible(id, next);
        row.classList.toggle('off', !next);
        tog.classList.toggle('on', next);
        updateLayersBadge();
      });
      list.appendChild(row);
    }
    updateLayersBadge();
  }

  function openLayersSheet() {
    if (!renderer.scene) return;
    $('mLayerSearch').value = '';
    renderLayersList();
    $('mLayersSheet').classList.remove('hidden');
  }
  function closeLayersSheet() {
    $('mLayersSheet').classList.add('hidden');
  }

  $('mToolLayers').addEventListener('click', openLayersSheet);
  $('mBtnLayersClose').addEventListener('click', closeLayersSheet);
  $('mLayersSheet').addEventListener('click', (ev) => {
    if (ev.target === $('mLayersSheet')) closeLayersSheet();
  });
  $('mLayerSearch').addEventListener('input', renderLayersList);
  $('mBtnLayersAllOn').addEventListener('click', () => {
    renderer.setAllLayersVisible(true);
    renderLayersList();
  });
  $('mBtnLayersAllOff').addEventListener('click', () => {
    renderer.setAllLayersVisible(false);
    renderLayersList();
  });

  // =========================================================================
  // Measure Tool (2-Point / Polyline Distance + Polygon Area + Magnetic OSNAP)
  // =========================================================================
  function updateMeasureHud() {
    const m = renderer.measure;
    $('mBtnMeasDist').classList.toggle('active', m.mode === 'dist');
    $('mBtnMeasArea').classList.toggle('active', m.mode === 'area');
    $('mBtnMeasSnap').classList.toggle('snap-on', m.snapEnabled);
    $('mToolMeasure').classList.toggle('active', m.active);

    const valEl = $('mMeasValue');
    const st = renderer.getMeasureStats();
    if (m.mode === 'dist') {
      if (st.count < 2) valEl.textContent = t('tapToMeasure');
      else valEl.textContent = t('distLabel', formatNum(st.totalDist), st.count > 2 ? formatNum(st.lastSeg) : '', st.unit);
    } else {
      if (st.count < 3) valEl.textContent = t('tapMoreArea');
      else valEl.textContent = t('areaLabel', formatNum(st.area), formatNum(st.perimeter), st.unit);
    }
  }

  function setMeasureActive(active) {
    renderer.measure.active = !!active;
    if (!active) renderer.clearMeasure();
    $('mMeasureHud').classList.toggle('hidden', !active);
    if (active) setChromeHidden(false);
    updateMeasureHud();
    renderer.requestDraw();
  }

  $('mToolMeasure').addEventListener('click', () => setMeasureActive(!renderer.measure.active));
  $('mBtnMeasClose').addEventListener('click', () => setMeasureActive(false));
  $('mBtnMeasDist').addEventListener('click', () => {
    renderer.measure.mode = 'dist';
    updateMeasureHud();
    renderer.requestDraw();
  });
  $('mBtnMeasArea').addEventListener('click', () => {
    renderer.measure.mode = 'area';
    updateMeasureHud();
    renderer.requestDraw();
  });
  $('mBtnMeasSnap').addEventListener('click', () => {
    renderer.measure.snapEnabled = !renderer.measure.snapEnabled;
    if (!renderer.measure.snapEnabled) renderer.measure.hoverPt = null;
    updateMeasureHud();
    renderer.requestDraw();
  });
  $('mMeasUnit').addEventListener('change', (ev) => {
    renderer.measure.unitOverride = ev.target.value;
    updateMeasureHud();
    renderer.requestDraw();
  });
  $('mBtnMeasUndo').addEventListener('click', () => {
    if (renderer.measure.points.length > 0) {
      renderer.measure.points.pop();
      updateMeasureHud();
      renderer.requestDraw();
    }
  });
  $('mBtnMeasClear').addEventListener('click', () => {
    renderer.clearMeasure();
    updateMeasureHud();
  });

  // =========================================================================
  // Theme Switcher (AutoCAD Dark ↔ White Paper) & Fit Extents
  // Button always shows the TARGET theme (what tapping it switches TO)
  // =========================================================================
  function syncThemeButton() {
    const showSun = renderer.isDark; // On Dark canvas -> show Sun ("Paper") to switch to White Paper!
    $('mLblTheme').textContent = showSun ? t('themeLight') : t('themeDark');
    $('mThemeIcon').innerHTML = showSun
      ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
      : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  }

  $('mToolTheme').addEventListener('click', () => {
    renderer.setTheme(!renderer.isDark);
    syncThemeButton();
  });

  $('mToolFit').addEventListener('click', () => {
    renderer.fitView(false);
    syncRotationUI();
  });

  // =========================================================================
  // 360° Map Rotation UI (Floating North Compass Pill + Drawer Controls)
  // =========================================================================
  function syncRotationUI() {
    const deg = Math.round(renderer.getRotationDeg()) % 360;
    $('mRotVal').textContent = `${deg}°`;
    $('mRotSlider').value = String(deg);
    $('mCompassDeg').textContent = `${deg}°`;
    $('mCompassNeedle').style.transform = `rotate(${deg}deg)`;
    const showCompass = hasOpenedDoc && deg !== 0;
    $('mCompassPill').classList.toggle('hidden', !showCompass);
  }

  $('mCompassPill').addEventListener('click', () => {
    renderer.setRotationDeg(0, false);
    syncRotationUI();
  });
  $('mBtnRotL90').addEventListener('click', () => {
    renderer.rotateByDeg(-90);
    syncRotationUI();
  });
  $('mBtnRotR90').addEventListener('click', () => {
    renderer.rotateByDeg(90);
    syncRotationUI();
  });
  $('mBtnRot180').addEventListener('click', () => {
    renderer.rotateByDeg(180);
    syncRotationUI();
  });
  $('mBtnRotReset').addEventListener('click', () => {
    renderer.setRotationDeg(0, false);
    syncRotationUI();
  });
  $('mRotSlider').addEventListener('input', (ev) => {
    renderer.setRotationDeg(Number(ev.target.value) || 0, true);
    syncRotationUI();
  });
  $('mRotSlider').addEventListener('change', (ev) => {
    renderer.setRotationDeg(Number(ev.target.value) || 0, false);
    syncRotationUI();
  });

  // =========================================================================
  // Layouts Switcher Sheet (Model / Paper Space Layouts)
  // =========================================================================
  function updateLayoutButton() {
    if (!renderer.layout) return;
    $('mLblLayout').textContent = renderer.layout.name || 'Model';
    $('mToolLayout').classList.toggle('active', renderer.layoutIdx > 0);
  }
  function openLayoutSheet() {
    if (!renderer.scene) return;
    const list = $('mLayoutList');
    list.innerHTML = '';
    renderer.scene.layouts.forEach((lo, idx) => {
      const item = document.createElement('div');
      item.className = 'm-layout-item' + (idx === renderer.layoutIdx ? ' active' : '');
      const nm = document.createElement('div');
      nm.className = 'm-layout-name';
      nm.textContent = lo.name;
      const mt = document.createElement('div');
      mt.className = 'm-layout-meta';
      mt.textContent = `${lo.segCount.toLocaleString()} segs • ${lo.texts.length} texts`;
      item.appendChild(nm);
      item.appendChild(mt);
      item.addEventListener('click', () => {
        renderer.setLayout(idx);
        updateLayoutButton();
        closeLayoutSheet();
      });
      list.appendChild(item);
    });
    $('mLayoutSheet').classList.remove('hidden');
  }
  function closeLayoutSheet() {
    $('mLayoutSheet').classList.add('hidden');
  }
  $('mToolLayout').addEventListener('click', openLayoutSheet);
  $('mBtnLayoutClose').addEventListener('click', closeLayoutSheet);
  $('mLayoutSheet').addEventListener('click', (ev) => {
    if (ev.target === $('mLayoutSheet')) closeLayoutSheet();
  });

  // =========================================================================
  // Drawing Info Modal & Check for Updates Modal
  // =========================================================================
  function openInfoModal() {
    if (!renderer.scene || !renderer.layout) return;
    closeDrawer();
    const m = renderer.scene.meta;
    const rows = [
      [t('infoFormat'), m.format],
      [t('infoVersion'), m.acadVersion],
      [t('infoUnits'), `${m.unitLabel} ($INSUNITS=${m.insUnitsCode})`],
      [t('infoLayers'), String(m.totalLayers)],
      [t('infoBlocks'), String(m.totalBlocks)],
      [t('infoSegs'), renderer.layout.segCount.toLocaleString()],
      [t('infoTexts'), renderer.layout.texts.length.toLocaleString()],
      [t('infoLayouts'), String(renderer.scene.layouts.length)]
    ];
    const body = $('mInfoBody');
    body.innerHTML = '';
    for (const [k, v] of rows) {
      const r = document.createElement('div');
      r.className = 'm-info-row';
      r.innerHTML = `<span class="m-info-k"></span><span class="m-info-v"></span>`;
      r.children[0].textContent = k;
      r.children[1].textContent = v;
      body.appendChild(r);
    }
    $('mInfoSheet').classList.remove('hidden');
  }
  $('mBtnDrawerInfo').addEventListener('click', openInfoModal);
  $('mInfoClose').addEventListener('click', () => $('mInfoSheet').classList.add('hidden'));
  $('mInfoSheet').addEventListener('click', (ev) => {
    if (ev.target === $('mInfoSheet')) $('mInfoSheet').classList.add('hidden');
  });

  // About App & Other Offline Apps Modal
  const OTHER_APPS = [
    {
      name: 'FastPlanPDF',
      url: 'https://github.com/Aurobindoji/FastPlanPDF/releases/latest',
      hi: 'बड़े इंजीनियरिंग प्लान और सैकड़ों पेजों की PDF के लिए 60 FPS वेक्टर व HD रास्टर व्यूअर।',
      en: '60 FPS CAD vector & HD raster PDF viewer for large engineering plans and multi-page documents.'
    },
    {
      name: 'GPS Photo Stamp',
      url: 'https://github.com/Aurobindoji/gps-photo-stamp/releases/latest',
      hi: 'लाइव GPS कैमरा और गैलरी फ़ोटो पर लोकेशन, कोऑर्डिनेट, समय, मौसम व EXIF स्टैम्प लगाने का ऐप।',
      en: 'Live GPS camera & gallery stamper with editable location, coordinates, timestamp, weather & EXIF.'
    },
    {
      name: 'FileSetu',
      url: 'https://github.com/Aurobindoji/FileSetu/releases/latest',
      hi: 'बिना इंटरनेट Wi-Fi/हॉटस्पॉट/USB से PC ↔ Android तेज़ फ़ाइल ट्रांसफ़र (केवल PC ब्राउज़र से) व MB रजिस्टर।',
      en: 'Offline PC ↔ Android file transfer over Wi-Fi/Hotspot/USB using only a PC browser, plus MB Register.'
    }
  ];

  function openAboutModal() {
    closeDrawer();
    $('mAboutDesc').textContent = t('aboutDesc');
    $('mAboutTrust').textContent = t('aboutTrust');
    $('mOtherAppsHdr').textContent = t('otherAppsHdr');
    const ver = (bridge && typeof bridge.getAppVersion === 'function') ? ('v' + bridge.getAppVersion()) : 'v1.0.14';
    $('mAboutVer').textContent = ver;
    const list = $('mOtherAppsList');
    list.innerHTML = '';
    for (const app of OTHER_APPS) {
      const item = document.createElement('div');
      item.className = 'm-other-item';
      item.innerHTML = `<div class="m-other-body"><div class="m-other-name"></div><div class="m-other-desc"></div></div><span class="m-other-arrow">↗</span>`;
      item.querySelector('.m-other-name').textContent = app.name;
      item.querySelector('.m-other-desc').textContent = lang === 'hi' ? app.hi : app.en;
      item.addEventListener('click', () => {
        if (bridge && typeof bridge.openExternalUrl === 'function') bridge.openExternalUrl(app.url);
        else window.open(app.url, '_blank');
      });
      list.appendChild(item);
    }
    $('mAboutSheet').classList.remove('hidden');
  }
  $('mBtnAbout').addEventListener('click', openAboutModal);
  $('mAboutClose').addEventListener('click', () => $('mAboutSheet').classList.add('hidden'));
  $('mAboutSheet').addEventListener('click', (ev) => {
    if (ev.target === $('mAboutSheet')) $('mAboutSheet').classList.add('hidden');
  });

  // Check for Updates
  $('mBtnUpdate').addEventListener('click', () => {
    closeDrawer();
    latestUpdateDownloadUrl = '';
    $('mUpdDownload').classList.add('hidden');
    $('mUpdProg').classList.add('hidden');
    updReady();
    $('mUpdateSheet').classList.remove('hidden');
    if (bridge && typeof bridge.checkForUpdates === 'function') {
      $('mUpdBody').textContent = t('updChecking');
      bridge.checkForUpdates();
    } else {
      $('mUpdBody').textContent = t('updWebOnly');
    }
  });
  $('mUpdClose').addEventListener('click', () => $('mUpdateSheet').classList.add('hidden'));
  // In-app update: download + verify in the app, then the Android installer (falls back to the browser)
  let updInApp = false;
  function updUi(pct, text, isErr) {
    $('mUpdProg').classList.remove('hidden');
    const bar = $('mUpdBarFill').parentElement;
    bar.classList.toggle('indeterminate', pct < 0);
    if (pct >= 0) $('mUpdBarFill').style.width = `${pct}%`;
    $('mUpdStatus').textContent = text;
    $('mUpdStatus').classList.toggle('err', Boolean(isErr));
  }
  function updReady(label) {
    $('mUpdDownload').disabled = false;
    $('mUpdDownload').textContent = label || t('downloadApk');
  }
  // Native side reports: download (pct) -> verify -> permission? -> installer, or error / denied
  window.__fpDwgOnUpdateProgress = function (jsonStr) {
    let st;
    try { st = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr; } catch (_) { return; }
    if (!st) return;
    $('mUpdateSheet').classList.remove('hidden');
    if (st.phase === 'download') updUi(st.pct >= 0 ? st.pct : -1, `${t('updDownloading')} ${st.pct >= 0 ? st.pct + '%' : ''}`);
    else if (st.phase === 'verify') updUi(100, t('updVerifying'));
    else if (st.phase === 'permission') updUi(100, t('updPermission'));
    else if (st.phase === 'installer') { updUi(100, t('updInstaller')); updReady(); }
    else if (st.phase === 'denied') { updUi(100, t('updDenied'), true); updReady(t('updRetry')); }
    else if (st.phase === 'error') { updUi(0, `${t('updFailed')}${st.error || ''}`, true); updReady(t('updRetry')); }
  };
  $('mUpdDownload').addEventListener('click', () => {
    if (updInApp && bridge && typeof bridge.downloadAndInstallUpdate === 'function') {
      if (bridge.downloadAndInstallUpdate()) {
        $('mUpdDownload').disabled = true;
        updUi(0, t('updDownloading'));
      }
      return;
    }
    if (latestUpdateDownloadUrl && bridge && typeof bridge.openExternalUrl === 'function') {
      bridge.openExternalUrl(latestUpdateDownloadUrl);
    }
    $('mUpdateSheet').classList.add('hidden');
  });

  function compareSemver(a, b) {
    const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  }

  window.__fpDwgOnUpdateResult = function (jsonStr) {
    try {
      const res = JSON.parse(jsonStr);
      if (!res.ok) {
        $('mUpdBody').textContent = t('updErr', res.error || 'Error');
        return;
      }
      const cur = res.currentVersion || '1.0.0';
      const tag = res.tag || ('v' + cur);
      if (compareSemver(tag, cur) > 0) {
        $('mUpdBody').textContent = t('updAvailable', cur, tag);
        latestUpdateDownloadUrl = res.downloadUrl || res.releaseUrl || '';
        updInApp = Boolean(res.inApp);
        if (latestUpdateDownloadUrl) $('mUpdDownload').classList.remove('hidden');
      } else {
        $('mUpdBody').textContent = t('updLatest', cur);
      }
    } catch (_) {
      $('mUpdBody').textContent = t('updErr', 'Invalid response');
    }
  };

  // Language switches
  $('mLangHi').addEventListener('click', () => { lang = 'hi'; applyLanguage(); });
  $('mLangEn').addEventListener('click', () => { lang = 'en'; applyLanguage(); });
  $('mHomeLangBtn').addEventListener('click', () => {
    lang = lang === 'hi' ? 'en' : 'hi';
    applyLanguage();
  });

  // =========================================================================
  // 60 FPS Precision Touch & Pointer Gestures
  // (World-Locked Pinch-Zoom, Zero-Drift Pan, Post-Pinch Finger-Lift Guard, Double-Tap Pinpoint)
  // =========================================================================
  const canvas = $('mCanvas');
  const pointers = new Map();
  let tapStart = null;
  let panAnchor = null;     // { wx, wy, zoom } locked world point under dragging finger
  let pinchAnchor = null;   // { wx, wy, dist0, zoom0 } locked world pinpoint between 2 fingers
  let hadPinchInGesture = false; // Prevents rogue 1-finger fling when lifting 2 fingers asynchronously!
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let singleTapTimer = null;

  function toCanvasXY(ev) {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  function onCanvasTap(sx, sy) {
    if (!renderer.layout) return;
    if (renderer.measure.active) {
      const snapped = renderer.findSnapPoint(sx, sy, 28);
      const pt = snapped || { ...renderer.screenToWorld(sx, sy), snapKind: -1 };
      renderer.measure.points.push(pt);
      renderer.measure.hoverPt = snapped || null;
      updateMeasureHud();
      renderer.requestDraw();
      return;
    }
    if (!$('mSearchRow').classList.contains('hidden')) return;
    setChromeHidden(!chromeHidden);
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!renderer.layout) return;
    try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
    const pos = toCanvasXY(ev);
    pointers.set(ev.pointerId, pos);

    if (pointers.size === 1) {
      hadPinchInGesture = false;
      pinchAnchor = null;
      panAnchor = null;
      tapStart = { x: pos.x, y: pos.y, time: performance.now(), moved: false };
      if (renderer.measure.active && renderer.measure.snapEnabled) {
        renderer.measure.hoverPt = renderer.findSnapPoint(pos.x, pos.y, 28);
        renderer.requestDraw();
      }
    } else if (pointers.size === 2) {
      // Lock exact world pinpoint, distance & twist angle between both fingers!
      hadPinchInGesture = true;
      tapStart = null;
      panAnchor = null;
      const pts = Array.from(pointers.values());
      const dist0 = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const mid0 = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      const ang0 = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      const wMid = renderer.screenToWorld(mid0.x, mid0.y);
      pinchAnchor = {
        wx: wMid.x,
        wy: wMid.y,
        dist0,
        zoom0: renderer.zoom,
        ang0,
        camAngle0: renderer.camAngle,
        rotUnlocked: false,
        rotOffset: 0
      };
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!renderer.layout) return;
    const pos = toCanvasXY(ev);
    if (!pointers.has(ev.pointerId)) {
      if (renderer.measure.active && renderer.measure.snapEnabled) {
        renderer.measure.hoverPt = renderer.findSnapPoint(pos.x, pos.y, 24);
        renderer.requestDraw();
      }
      return;
    }
    pointers.set(ev.pointerId, pos);

    if (pointers.size === 2 && pinchAnchor) {
      const pts = Array.from(pointers.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      const targetZoom = pinchAnchor.zoom0 * (dist / pinchAnchor.dist0);

      // Simultaneous 2-finger 360° twist rotation (7° deadzone prevents wobble during pure pinch-zoom!)
      let dAng = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x) - pinchAnchor.ang0;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;

      let targetAngle = pinchAnchor.camAngle0;
      const THRESH = 7 * Math.PI / 180;
      if (!pinchAnchor.rotUnlocked && Math.abs(dAng) > THRESH) {
        pinchAnchor.rotUnlocked = true;
        pinchAnchor.rotOffset = dAng > 0 ? THRESH : -THRESH;
      }
      if (pinchAnchor.rotUnlocked) {
        targetAngle = pinchAnchor.camAngle0 + (dAng - pinchAnchor.rotOffset);
      }

      // Mathematically keeps the exact pinpoint (wx, wy) glued between both fingertips while zooming + rotating!
      renderer.setCameraPinned(pinchAnchor.wx, pinchAnchor.wy, mid.x, mid.y, targetZoom, true, targetAngle);
      if (pinchAnchor.rotUnlocked) syncRotationUI();
    } else if (pointers.size === 1 && !hadPinchInGesture) {
      if (tapStart && !tapStart.moved) {
        // 10px touch deadzone prevents accidental movement or blur on normal taps!
        if (Math.hypot(pos.x - tapStart.x, pos.y - tapStart.y) < 10) return;
        tapStart.moved = true;
        const wStart = renderer.screenToWorld(pos.x, pos.y);
        panAnchor = { wx: wStart.x, wy: wStart.y, zoom: renderer.zoom };
        return;
      }
      if (panAnchor) {
        renderer.setCameraPinned(panAnchor.wx, panAnchor.wy, pos.x, pos.y, panAnchor.zoom, true);
      }
    }
  });

  function onPointerEnd(ev) {
    const pos = toCanvasXY(ev);
    pointers.delete(ev.pointerId);

    if (pointers.size < 2) {
      pinchAnchor = null;
    }

    if (pointers.size === 0) {
      const wasTap = !hadPinchInGesture && tapStart && !tapStart.moved && (performance.now() - tapStart.time < 320);
      if (hadPinchInGesture) {
        // Gentle magnetic snap back to 0° North if twisted within ±4°
        const deg = renderer.getRotationDeg();
        if (deg < 4 || deg > 356) {
          renderer.camAngle = 0;
        }
        syncRotationUI();
      }
      hadPinchInGesture = false;
      panAnchor = null;
      tapStart = null;
      renderer.endInteractionNow();

      if (wasTap) {
        const now = performance.now();
        if (!renderer.measure.active && now - lastTapTime < 280 && Math.hypot(pos.x - lastTapX, pos.y - lastTapY) < 34) {
          if (singleTapTimer) clearTimeout(singleTapTimer);
          lastTapTime = 0;
          const fitZ = renderer.fitZoom || renderer.minZoom;
          if (renderer.zoom > fitZ * 18) renderer.fitView();
          else {
            const wPt = renderer.screenToWorld(pos.x, pos.y);
            renderer.setCameraPinned(wPt.x, wPt.y, pos.x, pos.y, renderer.zoom * 3.0);
            renderer.endInteractionNow();
          }
        } else {
          lastTapTime = now;
          lastTapX = pos.x;
          lastTapY = pos.y;
          if (renderer.measure.active) {
            onCanvasTap(pos.x, pos.y);
          } else {
            singleTapTimer = setTimeout(() => onCanvasTap(pos.x, pos.y), 240);
          }
        }
      }
    }
  }

  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);

  // Desktop mouse wheel zoom support (for Chrome verification & future desktop use)
  canvas.addEventListener('wheel', (ev) => {
    if (!renderer.layout) return;
    ev.preventDefault();
    const pos = toCanvasXY(ev);
    const factor = ev.deltaY < 0 ? 1.18 : (1 / 1.18);
    renderer.zoomAt(factor, pos.x, pos.y);
  }, { passive: false });

  window.addEventListener('resize', () => {
    renderer.resize(window.innerWidth, window.innerHeight);
  });

  // =========================================================================
  // Android Hardware Back Button Stack
  // =========================================================================
  window.__fpDwgHandleAndroidBack = function () {
    if (!$('mAboutSheet').classList.contains('hidden')) { $('mAboutSheet').classList.add('hidden'); return 'handled'; }
    if (!$('mUpdateSheet').classList.contains('hidden')) { $('mUpdateSheet').classList.add('hidden'); return 'handled'; }
    if (!$('mShareSheet').classList.contains('hidden')) { $('mShareSheet').classList.add('hidden'); return 'handled'; }
    if (!$('mInfoSheet').classList.contains('hidden')) { $('mInfoSheet').classList.add('hidden'); return 'handled'; }
    if (!$('mLayersSheet').classList.contains('hidden')) { closeLayersSheet(); return 'handled'; }
    if (!$('mLayoutSheet').classList.contains('hidden')) { closeLayoutSheet(); return 'handled'; }
    if ($('mDrawer').classList.contains('open')) { closeDrawer(); return 'handled'; }
    if (!$('mSearchRow').classList.contains('hidden')) { closeSearch(); return 'handled'; }
    if (renderer.measure.active) { setMeasureActive(false); return 'handled'; }
    if (hasOpenedDoc) { closeDrawingToHome(); return 'handled'; }
    return 'exit';
  };

  // Back with a drawing open: close it and show the Recent Files screen (also after Open With)
  function closeDrawingToHome() {
    loadSeq++;   // a drawing still parsing must not appear behind the Home screen
    hasOpenedDoc = false;
    currentFileId = null;
    currentFileName = '';
    renderer.scene = null;
    renderer.layout = null;   // renderNow() draws only the background when there is no layout
    renderer.searchHighlight = null;
    renderer.requestDraw();
    setBusy(false);
    $('mTopBar').classList.add('hidden');
    $('mBottomDock').classList.add('hidden');
    $('mBtnDrawerInfo').classList.add('hidden');
    $('mDrawerRotateCard').classList.add('hidden');
    if ($('mCompassPill')) $('mCompassPill').classList.add('hidden');
    setChromeHidden(false);
    refreshRecentsUI();
    $('mHome').classList.remove('hidden');
  }

  // =========================================================================
  // Startup Init
  // =========================================================================
  renderer.resize(window.innerWidth, window.innerHeight);
  if (bridge && typeof bridge.getAppVersion === 'function') {
    const ver = 'v' + bridge.getAppVersion();
    $('mUpdateVer').textContent = ver;
    const spVer = document.querySelector('.m-splash-ver');
    if (spVer) spVer.textContent = ver;
  }
  applyLanguage();
  if (bridge && typeof bridge.onReady === 'function') {
    bridge.onReady();
  }
})();
