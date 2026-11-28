// Easing and tweens. Curves follow the teardown taste rules:
// entrances (0.16, 1, 0.3, 1), exits (0.6, 0, 0.9, 0.35), state to state (0.65, 0, 0.35, 1).

export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  const dsx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-5) return sy(t);
      const d = dsx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-5) break;
      if (v < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}

export const EASE = {
  enter: cubicBezier(0.16, 1, 0.3, 1),
  exit: cubicBezier(0.6, 0, 0.9, 0.35),
  move: cubicBezier(0.65, 0, 0.35, 1),
  linear: (x) => x,
};

/** Shared clock in seconds, advanced once per frame by the render loop. */
export const clock = { t: 0, dt: 0 };

export class Tween {
  constructor(v = 0) {
    this.v = v; this.a = v; this.b = v;
    this.t0 = 0; this.d = 0; this.e = EASE.move; this.done = true;
  }
  to(b, d = 0.9, e = EASE.move) {
    if (b === this.b) return this;
    this.a = this.v; this.b = b; this.t0 = clock.t; this.d = d; this.e = e;
    this.done = d <= 0;
    if (this.done) this.v = b;
    return this;
  }
  snap(v) { this.v = this.a = this.b = v; this.done = true; return this; }
  step() {
    if (this.done) return this.v;
    const k = Math.min(1, (clock.t - this.t0) / this.d);
    this.v = this.a + (this.b - this.a) * this.e(k);
    if (k >= 1) { this.v = this.b; this.done = true; }
    return this.v;
  }
}

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, k) => a + (b - a) * k;
