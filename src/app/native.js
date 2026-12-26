// FastPlanDWG: everything the page may ask Android for. Without Android (a desktop browser) the
// same calls do nothing or use a browser counterpart.
// SPDX-License-Identifier: GPL-3.0-or-later

const bridge = globalThis.FastPlanNative || null;

function call(method, ...args) {
  if (!bridge) return undefined;
  try { return bridge[method](...args); } catch (err) {
    console.error(`native ${method}`, err);
    return undefined;
  }
}

function json(text, fallback) {
  try { return JSON.parse(text) ?? fallback; } catch { return fallback; }
}

export const native = {
  available: Boolean(bridge),
  /** { version, openedWithFile } */
  start: () => json(call('start'), { version: '', openedWithFile: false }),
  pickFile: () => call('pickFile'),
  /** [{ id, name, size, time }], newest first */
  recents: () => json(call('recents'), []),
  openRecent: (id) => call('openRecent', id),
  /** The drawing could be read: remember it. */
  opened: (token) => call('opened', token),
  shareDrawing: (token) => call('shareDrawing', token),
  shareApp: () => call('shareApp'),
  /** Only names from a fixed list inside the app, never an address. */
  openLink: (name) => call('openLink', name),
  checkUpdate: () => call('checkUpdate'),
  installUpdate: () => call('installUpdate') === true,
  drawingUrl: (token) => `/drawing/${encodeURIComponent(token)}`,

  /** handlers: { open(token, name), openFailed(), updateFound(json), updateStep(json), back() } */
  listen(handlers) {
    globalThis.fastPlan = Object.freeze({
      open: (token, name) => { handlers.open(String(token), String(name)); },
      openFailed: () => { handlers.openFailed(); },
      updateFound: (text) => { handlers.updateFound(json(text, {})); },
      updateStep: (text) => { handlers.updateStep(json(text, {})); },
      back: () => (handlers.back() ? 'handled' : 'exit')
    });
    call('ready');
  }
};
