# FastPlanDWG

A small, fast, fully offline Android viewer for AutoCAD **DWG** (R13 to 2018+) and **DXF** drawings. DWG files are decoded by [GNU LibreDWG](https://www.gnu.org/software/libredwg/), compiled to WebAssembly.

## Features

- Lines, polylines (bulges, widths), arcs, circles, ellipses, splines, hatches (solid and pattern), blocks with attributes, dimensions, leaders, multileaders, tables, TEXT and MTEXT
- Model and paper sheets, with their viewports into the model
- Layers: on/off, search, colours, counts
- Measuring: distance and area, snapping to end, middle and centre points, unit from the drawing or chosen by hand
- Text search, 360° rotation, dark and paper theme, Hindi and English
- Recent files that still open after WhatsApp or a file manager has withdrawn access
- Update check inside the app, sharing of drawings and of the app itself, festival launcher icons

## Build

Needs Node 20+, JDK 17+, Gradle 8.13+ and the Android SDK (platform 36, build tools 36.0.0).

```bash
npm ci
npm test
npm run prepare:android
cd android
gradle assembleRelease
```

Use `npm ci`, not `npm install`: it installs exactly the LibreDWG build whose checksum is in `package-lock.json`.

The version is set in `package.json` only: raise `version` and `androidVersionCode` for every release. Signing is described in `android/app/build.gradle`.

### Releasing

The app installs an update only if the GitHub release

1. has a tag that is newer than the installed version, such as `v2.1.0`,
2. holds an `.apk` with a higher `androidVersionCode`, signed with the same key, and
3. lists a SHA-256 digest for that file. GitHub adds it by itself on upload.

## How it works

| Part | Task |
| --- | --- |
| `src/core` | Pure logic without a browser: DXF reader, LibreDWG adapter, scene builder, units, text |
| `src/worker` | Runs all of that in the background, and keeps finished scenes of recent drawings |
| `src/app` | Screen: camera, painter, gestures, texts, Android calls |
| `android` | WebView shell: serves the page from the APK, opens, copies and shares files, updates |

**Speed.** Shapes are sorted by style and position and packed into typed arrays in groups of 64, each with a bounding box. Drawing a view means walking those boxes. A frame spends only a few milliseconds on painting; meanwhile the last finished picture is moved and scaled with the finger. Specks smaller than a pixel are drawn once per pixel.

**Safety.** A drawing is untrusted input:

- It is decoded in a worker that can reach neither the page nor Android.
- Limits on block nesting, repeats and shapes stop files made to freeze the app. The app says so when part of a drawing was left out.
- The page has a strict Content-Security-Policy and no network. Android refuses every address except the app's own files.
- The page asks Android for things by id or fixed name, never by path or web address.
- Only `content://` files of other apps are accepted, so no app can make this one open its own private files.
- Updates must match in size, SHA-256, package, version and signing key.

## License

GPL-3.0-or-later, as required by GNU LibreDWG.
