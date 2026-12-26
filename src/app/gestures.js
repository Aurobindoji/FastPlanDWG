// FastPlanDWG: one finger pans, two fingers zoom and turn, double tap zooms in or fits.
// SPDX-License-Identifier: GPL-3.0-or-later

const TAP_SLOP = 10;                    // px a tap may wander
const TAP_MS = 320;
const DOUBLE_MS = 280;
const TWIST_START = (7 * Math.PI) / 180; // below this, a pinch does not turn the drawing
const NORTH_SNAP = 4;                   // degrees

/** on: { tap(x, y), hover(x, y), turned(), tapsAreSingle() } */
export function attachGestures(canvas, renderer, on) {
  const fingers = new Map();
  let tap = null;      // { x, y, time }
  let pan = null;      // world point under the finger
  let pinch = null;
  let lastTap = null;
  let tapTimer = 0;

  const place = (ev) => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };
  const pair = () => {
    const [a, b] = [...fingers.values()];
    return {
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      dist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x)
    };
  };
  const startPan = (p) => { pan = renderer.toWorld(p.x, p.y); };
  const startPinch = () => {
    const p = pair();
    pinch = { ...p, world: renderer.toWorld(p.x, p.y), zoom: renderer.camera.zoom, turn: renderer.camera.angle, offset: null };
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (!renderer.layout) return;
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* pointer already gone */ }
    const p = place(ev);
    fingers.set(ev.pointerId, p);
    pan = null;
    if (fingers.size === 1) {
      tap = { ...p, time: performance.now() };
      on.hover(p.x, p.y);
    } else {
      tap = null;
      pinch = null;
      if (fingers.size === 2) { renderer.setMoving(true); startPinch(); }
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!renderer.layout) return;
    const p = place(ev);
    if (!fingers.has(ev.pointerId)) { on.hover(p.x, p.y); return; }
    fingers.set(ev.pointerId, p);
    if (pinch && fingers.size === 2) {
      const now = pair();
      let twist = now.angle - pinch.angle;
      twist = Math.atan2(Math.sin(twist), Math.cos(twist));
      if (pinch.offset === null && Math.abs(twist) > TWIST_START) pinch.offset = Math.sign(twist) * TWIST_START;
      const angle = pinch.offset === null ? pinch.turn : pinch.turn + twist - pinch.offset;
      renderer.pin(pinch.world.x, pinch.world.y, now.x, now.y, pinch.zoom * (now.dist / pinch.dist), angle);
      if (pinch.offset !== null) on.turned();
    } else if (fingers.size === 1) {
      if (tap && Math.hypot(p.x - tap.x, p.y - tap.y) >= TAP_SLOP) {
        tap = null;
        renderer.setMoving(true);
        startPan(p);
      } else if (pan) renderer.pin(pan.x, pan.y, p.x, p.y);
    }
  });

  const release = (ev, cancelled) => {
    if (!fingers.delete(ev.pointerId)) return;
    const p = place(ev);
    const pinched = pinch !== null;
    pinch = null;
    if (fingers.size === 1 && pinched) {
      startPan([...fingers.values()][0]);   // the finger that stays goes on dragging without a jump
      return;
    }
    if (fingers.size) return;
    pan = null;
    const deg = renderer.degrees;
    if (deg !== 0 && (deg <= NORTH_SNAP || deg >= 360 - NORTH_SNAP)) renderer.setDegrees(0);
    on.turned();
    renderer.setMoving(false);
    const tapped = tap && !cancelled && performance.now() - tap.time < TAP_MS;
    tap = null;
    if (!tapped) return;
    if (on.tapsAreSingle()) { on.tap(p.x, p.y); return; }
    const time = performance.now();
    if (lastTap && time - lastTap.time < DOUBLE_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 34) {
      clearTimeout(tapTimer);
      lastTap = null;
      if (renderer.camera.zoom > renderer.fitZoom * 18) renderer.fit(); else renderer.zoomAt(3, p.x, p.y);
      return;
    }
    lastTap = { ...p, time };
    tapTimer = setTimeout(() => on.tap(p.x, p.y), DOUBLE_MS - 30);
  };
  canvas.addEventListener('pointerup', (ev) => release(ev, false));
  canvas.addEventListener('pointercancel', (ev) => release(ev, true));

  let wheelTimer = 0;
  canvas.addEventListener('wheel', (ev) => {
    if (!renderer.layout) return;
    ev.preventDefault();
    const p = place(ev);
    renderer.setMoving(true);
    renderer.zoomAt(Math.exp(-Math.max(-120, Math.min(120, ev.deltaY)) * 0.0015), p.x, p.y);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { if (!fingers.size) renderer.setMoving(false); }, 140);
  }, { passive: false });
}
