// FastPlanDWG: finished scenes of recent drawings, so opening the same file again skips parsing.
// Lives in the worker: hashing, reading and copying hundreds of MB never touch the UI thread.
// SPDX-License-Identifier: GPL-3.0-or-later

import { sceneBuffers } from '../core/scene-builder.js';

const DB_NAME = 'fastplandwg-scenes';
const OLD_DB_NAME = 'fastplandwg-cache';
const MAX_ITEMS = 8;
const MAX_BYTES = 256 * 1024 * 1024;
/** Bump whenever the scene format or the way scenes are built changes. */
const SCENE_FORMAT = 1;

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = tx.onerror = () => reject(tx.error);
});

let opening = null;
function open() {
  opening ||= (async () => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('scenes');
      request.result.createObjectStore('index', { keyPath: 'key' });
      indexedDB.deleteDatabase(OLD_DB_NAME);
    };
    return done(request);
  })();
  return opening;
}

export async function cacheKey(buffer) {
  try {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
    return SCENE_FORMAT + ':' + Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;   // no secure context: work without the cache
  }
}

export async function readScene(key) {
  if (!key) return null;
  try {
    const db = await open();
    const scene = await done(db.transaction('scenes').objectStore('scenes').get(key));
    if (!scene) return null;
    const tx = db.transaction('index', 'readwrite');
    const row = await done(tx.objectStore('index').get(key));
    if (row) tx.objectStore('index').put({ ...row, used: Date.now() });
    return scene;
  } catch {
    return null;
  }
}

/** The copy is taken before this returns to the event loop, so the scene may be transferred next. */
export async function writeScene(key, scene) {
  if (!key) return;
  const size = sceneBuffers(scene).reduce((sum, b) => sum + b.byteLength, 0);
  if (size > MAX_BYTES / 2) return;
  try {
    const db = await open();
    const tx = db.transaction(['scenes', 'index'], 'readwrite');
    tx.objectStore('scenes').put(scene, key);
    tx.objectStore('index').put({ key, size, used: Date.now() });
    finished(tx).then(() => prune(db)).catch(() => {});
  } catch { /* the cache is only a speed-up */ }
}

async function prune(db) {
  const tx = db.transaction(['scenes', 'index'], 'readwrite');
  const rows = await done(tx.objectStore('index').getAll());
  rows.sort((a, b) => b.used - a.used);
  let total = 0;
  rows.forEach((row, i) => {
    total += row.size;
    if (i < MAX_ITEMS && total <= MAX_BYTES) return;
    tx.objectStore('scenes').delete(row.key);
    tx.objectStore('index').delete(row.key);
  });
  await finished(tx);
}
