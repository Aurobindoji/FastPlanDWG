# FastPlanDWG

Ultra-lightweight (**2.61 MB**), **100% offline**, **60 FPS** Android CAD Viewer for native AutoCAD **`.dwg`** (`R13–R2018+`) and **`.dxf`** engineering drawings — powered by **GNU LibreDWG** (`@mlightcad/libredwg-web`) and a custom spatial-grid Canvas engine.

## Features (v1.0.0 — Android)
- **Native `.dwg` & `.dxf` Offline Decoding:** Opens AutoCAD `.dwg` (`R13–R2018+`) inside an off-thread WebAssembly Worker (GNU LibreDWG) and ASCII `.dxf` via a fast zero-dependency parser, with automatic main-thread fallback.
- **60–120 FPS Dual-Layer Spatial Renderer:** Full-sheet offscreen backing cache for fluid pinch-to-zoom & pan, paired with a `96×96` spatial-grid live vector redraw for razor-sharp extreme zoom.
- **Comprehensive 2D CAD Geometry:** `LINE`, `LWPOLYLINE` / `POLYLINE2D` / `POLYLINE3D` (with bulge arcs & widths), `ARC`, `CIRCLE`, `ELLIPSE`, `SPLINE` (Cox-de Boor B-spline), `HATCH` (solid fills & boundaries), `SOLID` / `3DFACE`, recursive `INSERT` blocks (with scale/rotation/MINSERT/`ATTRIB`), `DIMENSION`, `LEADER`, `MLINE`, `TEXT`, and `MTEXT`.
- **Layers (`📑`):** Instant O(1) toggle ON/OFF per layer, layer search, ACI color swatches, entity counts, and All ON / All OFF controls.
- **Measure (`📏`) + Magnetic OSNAP:** Multi-point Distance and Polygon Area measurement with automatic `$INSUNITS` detection (`m`, `mm`, `cm`, `ft`, `in`), manual unit override, and magnetic Endpoint / Midpoint / Center snapping.
- **Text Search (`🔍`):** Search across `TEXT`, `MTEXT`, and block `ATTRIB` labels with match counter (`1/N`), Prev/Next navigation, auto-zoom pinpoint, and animated amber radar highlight.
- **Model & Paper Space Layouts:** Switch cleanly between `Model` and Paper Space layouts (including projected `VIEWPORT` views).
- **AutoCAD Dark & White Paper Themes (`🌙`):** Theme-adaptive 256-color AutoCAD ACI palette for high contrast in both dark blueprint mode and bright daylight paper mode.
- **Clean Mobile Shell:** Cinematic blueprint splash screen, minimal auto-hiding top bar, floating glassmorphic bottom CAD dock, left `☰` drawer, Android *Open With* / *Share*, Recent Files (with `☰` menu on the Recent Files screen too), bilingual **हिन्दी / English** UI, and About.
- **In-app updates** (v1.0.7): `☰` → Check for Updates downloads the new APK inside the app with a progress bar, checks it (SHA-256, size, package, version) and opens the Android installer. Android asks once to allow installs from this app (Android 17: choose "Always allow").
- **Festival icons** (v1.0.11): around Holi, Diwali, Eid, Christmas and New Year (the day before and the day itself) the launcher icon changes to a festival version by itself, offline, and goes back afterwards.
- **Faster update start** (v1.0.10): the in-app update no longer waits up to 15 s when one download server address does not answer.
- **Better Fit** (v1.0.9): opening a drawing fits it to its real lines and circles; a stray hatch or text far away no longer leaves the drawing small at the top.
- **Instant re-open** (v1.0.8): a drawing opened before is kept in a local cache (newest 6), so opening the same file again skips parsing and shows it almost at once.
- **Share app** (v1.0.8): the share button (and ☰ → Share App) can also send the app itself as an APK file.
- **Back button** (v1.0.7): closes the open drawing and returns to Recent Files; on Recent Files it moves the app to the background.

## Build (Android Release APK)
```bash
npm install
npm run prepare:android
npm test
cd android
gradle assembleRelease --no-daemon
```

## License
Licensed under **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**, in compliance with GNU LibreDWG.
