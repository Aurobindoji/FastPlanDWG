// FastPlanDWG: owns the parser worker. One drawing at a time; a newer one stops the older at once.
// SPDX-License-Identifier: GPL-3.0-or-later

const IDLE_MS = 45000;   // then the worker goes, and with it LibreDWG's large WASM memory

export class DrawingLoader {
  constructor() {
    this.worker = null;
    this.job = null;
    this.seq = 0;
    this.idle = 0;
  }

  start() {
    clearTimeout(this.idle);
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../worker/parse-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = this.job;
      if (!job || data.id !== job.id) return;
      if (data.stage) { job.onStage(data.stage, data.format); return; }
      this.job = null;
      this.sleepLater();
      if (data.scene) job.resolve(data);
      else job.reject(Object.assign(new Error(data.error), { detail: data.detail }));
    };
    worker.onerror = (ev) => {
      ev.preventDefault?.();
      const job = this.job;
      this.stop();
      // Nothing came back at all: this WebView cannot run module workers (older than Chrome 80).
      job?.reject(Object.assign(new Error('E_WORKER'), { detail: ev.message }));
    };
    this.worker = worker;
    return worker;
  }

  stop() {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    this.job = null;
  }

  sleepLater() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.job) this.stop(); }, IDLE_MS);
  }

  /** Compiles LibreDWG ahead of the first DWG. */
  warm() {
    if (this.job) return;
    this.start().postMessage({ type: 'warm' });
    this.sleepLater();
  }

  /** Stops the running job; its promise is rejected with E_CANCELLED. */
  cancel() {
    const job = this.job;
    if (!job) return;
    this.stop();
    job.reject(new Error('E_CANCELLED'));
  }

  /** The buffer is handed over and must not be used afterwards. */
  open(buffer, name, onStage) {
    this.cancel();
    return new Promise((resolve, reject) => {
      try {
        const worker = this.start();
        this.job = { id: ++this.seq, resolve, reject, onStage };
        worker.postMessage({ type: 'open', id: this.job.id, buffer, name }, [buffer]);
      } catch (err) {
        this.stop();
        reject(Object.assign(new Error('E_WORKER'), { detail: String(err) }));
      }
    });
  }
}
