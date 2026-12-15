/* FastPlanDWG — Parsed-drawing cache (instant re-open of the same file)
 * License: GPL-3.0-or-later
 *
 * Most of the time to open a big DWG goes into LibreDWG's convert() step. The finished
 * scene (typed arrays + layer/layout data, the same object the worker posts back) is kept
 * in IndexedDB, keyed by the SHA-256 of the file's bytes plus the app version, so opening
 * the same file again skips parsing completely. Only the newest MAX_ITEMS scenes are kept.
 */
(function (root) {
  'use strict';

  const DB_NAME = 'fastplandwg-cache';
  const STORE = 'scenes';
  const MAX_ITEMS = 6;
  // Bump when cad_geometry.js builds scenes differently (e.g. g2 = Fit ignores far-away fills),
  // so scenes saved by an older build are never reused.
  const GEOMETRY_VERSION = 'g4';   // g4: hatch ellipse / spline edges, grid over view bounds (g3: islands, clipped viewports)
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        if (!root.indexedDB) { resolve(null); return; }
        const req = root.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const st = db.createObjectStore(STORE, { keyPath: 'key' });
            st.createIndex('savedAt', 'savedAt');
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  // SHA-256 of the file bytes + app version (a new app version may build scenes differently)
  async function keyFor(buffer, appVersion) {
    try {
      if (!root.crypto || !root.crypto.subtle) return null;
      const dig = await root.crypto.subtle.digest('SHA-256', buffer);
      const hex = Array.from(new Uint8Array(dig), (b) => b.toString(16).padStart(2, '0')).join('');
      return `${appVersion || 'dev'}:${GEOMETRY_VERSION}:${hex}`;
    } catch (_) {
      return null;
    }
  }

  async function get(key) {
    if (!key) return null;
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result ? req.result.scene : null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  // Must be called BEFORE the scene is changed by the viewer (IndexedDB copies it right away)
  // Resolves as soon as IndexedDB has taken its copy of the scene (so the caller may then change
  // it); writing to disk and pruning old scenes go on in the background.
  async function put(key, scene) {
    if (!key || !scene) return;
    const db = await openDb();
    if (!db) return;
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ key, savedAt: Date.now(), scene });   // structured clone happens here
      tx.oncomplete = () => { prune(db).catch(() => {}); };
    } catch (_) {}
  }

  // Keep only the newest MAX_ITEMS scenes
  function prune(db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, 'readwrite');
        const idx = tx.objectStore(STORE).index('savedAt');
        const keys = [];
        const cur = idx.openKeyCursor(null, 'prev');
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) {
            keys.slice(MAX_ITEMS).forEach((k) => tx.objectStore(STORE).delete(k));
            return;
          }
          keys.push(c.primaryKey);
          c.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  root.SceneCache = { keyFor, get, put };
})(typeof globalThis !== 'undefined' ? globalThis : self);
