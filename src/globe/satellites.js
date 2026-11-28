import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { clock, clamp } from '../util/anim.js';

const SEG = 72;
const INK = '#17212B';
const ACCENT = '#FF4F1A';

function arcPoints(a, b, out) {
  const ang = a.angleTo(b);
  const alt = 0.05 + 0.34 * (ang / Math.PI);
  const sinA = Math.sin(ang) || 1e-6;
  out.length = 0;
  for (let i = 0; i <= SEG; i++) {
    const s = i / SEG;
    const wa = Math.sin((1 - s) * ang) / sinA;
    const wb = Math.sin(s * ang) / sinA;
    const r = 1.016 + alt * Math.sin(Math.PI * s);
    out.push(new THREE.Vector3().copy(a).multiplyScalar(wa).addScaledVector(b, wb).normalize().multiplyScalar(r));
  }
  return out;
}

/**
 * Satellite comets that bounce from country to country.
 * A dashed Line2 whose dash offset slides along the arc gives the head and its fading tail.
 */
class Comet {
  constructor(sats, color) {
    this.sats = sats;
    this.mat = new LineMaterial({ color, linewidth: 2.2, transparent: true, opacity: 0.85, dashed: true, dashSize: 1, gapSize: 10, depthWrite: false });
    this.line = null;
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.011, 14, 10), new THREE.MeshBasicMaterial({ color: ACCENT }));
    this.ripple = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1, 48),
      new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.head.visible = false;
    this.ripple.visible = false;
    sats.group.add(this.head, this.ripple);
    this.pts = [];
    this.dist = [];
    this.state = 'idle';
    this.wait = 0;
    this.at = null;
  }

  hop(from, to) {
    this.from = from; this.to = to;
    arcPoints(from.dir, to.dir, this.pts);
    const flat = [];
    for (const p of this.pts) flat.push(p.x, p.y, p.z);
    const geo = new LineGeometry();
    geo.setPositions(flat);
    if (this.line) { this.sats.group.remove(this.line); this.line.geometry.dispose(); }
    this.line = new Line2(geo, this.mat);
    this.line.computeLineDistances();
    this.line.raycast = () => {};
    this.sats.group.add(this.line);
    this.dist.length = 0;
    let acc = 0;
    this.dist.push(0);
    for (let i = 1; i < this.pts.length; i++) { acc += this.pts[i].distanceTo(this.pts[i - 1]); this.dist.push(acc); }
    this.len = acc;
    this.tail = Math.max(0.12, acc * 0.38);
    this.mat.dashSize = this.tail;
    this.mat.gapSize = (acc + this.tail) * 3;
    this.dur = 1.6 + acc * 1.1;
    this.t0 = clock.t;
    this.landed = false;
    this.state = 'fly';
    this.head.visible = true;
  }

  pointAt(d, out) {
    const ds = this.dist;
    if (d <= 0) return out.copy(this.pts[0]);
    if (d >= this.len) return out.copy(this.pts[this.pts.length - 1]);
    let i = 1;
    while (i < ds.length && ds[i] < d) i++;
    const k = (d - ds[i - 1]) / (ds[i] - ds[i - 1] || 1);
    return out.copy(this.pts[i - 1]).lerp(this.pts[i], k);
  }

  update(dt) {
    if (this.state === 'wait') {
      this.wait -= dt;
      if (this.wait <= 0) {
        if (!this.sats.active) { this.state = 'idle'; return; }
        const next = this.sats.pickNext(this.at);
        if (next) this.hop(this.at, next);
      }
    }
    if (this.state === 'fly') {
      const k = clamp((clock.t - this.t0) / this.dur, 0, 1);
      // sine in-out: a satellite eases off the pad and into the landing
      const e = 0.5 - 0.5 * Math.cos(Math.PI * k);
      const head = e * (this.len + this.tail);
      this.mat.dashOffset = this.tail - head;
      this.pointAt(head, this.head.position);
      this.head.visible = head < this.len;
      if (!this.landed && head >= this.len) {
        this.landed = true;
        this.at = this.to;
        this.rippleAt(this.to);
        this.sats.emitLand(this.to, this.from);
      }
      if (k >= 1) {
        this.state = 'wait';
        this.wait = 0.25 + Math.random() * 0.9;
        if (this.line) this.line.visible = false;
      } else if (this.line) this.line.visible = true;
    }
    if (this.ripple.visible) {
      const k = clamp((clock.t - this.rippleT) / 1.3, 0, 1);
      this.ripple.scale.setScalar(0.006 + 0.07 * (1 - (1 - k) * (1 - k)));
      this.ripple.material.opacity = 0.8 * (1 - k);
      if (k >= 1) this.ripple.visible = false;
    }
  }

  rippleAt(c) {
    this.ripple.position.copy(c.dir).multiplyScalar(1.02);
    this.ripple.lookAt(c.dir.clone().multiplyScalar(2));
    this.ripple.visible = true;
    this.rippleT = clock.t;
  }

  stop() {
    this.state = 'idle';
    this.head.visible = false;
    if (this.line) this.line.visible = false;
  }
}

export class Satellites {
  constructor(globe) {
    this.globe = globe;
    this.group = new THREE.Group();
    globe.root.add(this.group);
    this.active = false;
    this.handlers = [];
    this.pool = globe.atlas.countries.filter((c) => c.area > 60000 || c.lands.length > 3);
    this.comets = Array.from({ length: 6 }, (_, i) => new Comet(this, i % 3 === 0 ? ACCENT : INK));

    // One satellite always in orbit, so the page is never dead still.
    const orbitR = 1.52;
    const ring = [];
    for (let i = 0; i <= 160; i++) {
      const a = (i / 160) * Math.PI * 2;
      ring.push(new THREE.Vector3(Math.cos(a) * orbitR, 0, Math.sin(a) * orbitR));
    }
    this.orbit = new THREE.Group();
    this.orbit.rotation.set(0.9, 0.2, 0.35);
    const ringLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(ring),
      new THREE.LineDashedMaterial({ color: INK, transparent: true, opacity: 0.16, dashSize: 0.03, gapSize: 0.03 }),
    );
    ringLine.computeLineDistances();
    ringLine.raycast = () => {};
    this.orbiter = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.01, 0.01), new THREE.MeshStandardMaterial({ color: INK, roughness: 0.6 }));
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.002, 0.016), new THREE.MeshStandardMaterial({ color: '#3C5A73', roughness: 0.5 }));
    this.orbiter.add(panel);
    this.orbit.add(ringLine, this.orbiter);
    this.orbitR = orbitR;
    globe.root.add(this.orbit);
  }

  onLand(fn) { this.handlers.push(fn); }
  emitLand(c, from) { for (const fn of this.handlers) fn(c, from); }

  pickNext(from) {
    for (let tries = 0; tries < 40; tries++) {
      const c = this.pool[(Math.random() * this.pool.length) | 0];
      if (!from) return c;
      const ang = from.dir.angleTo(c.dir);
      if (c !== from && ang > 0.3 && ang < 1.7) return c;
    }
    return this.pool[(Math.random() * this.pool.length) | 0];
  }

  setActive(on) {
    if (on === this.active) return;
    this.active = on;
    if (on) {
      // Start near what the camera sees so the first hops are on screen.
      const camDir = this.globe.camera.position.clone().normalize();
      const visible = this.pool.filter((c) => c.dir.dot(camDir) > 0.35);
      this.comets.forEach((cm, i) => {
        cm.at = visible.length ? visible[(Math.random() * visible.length) | 0] : this.pickNext(null);
        cm.state = 'wait';
        cm.wait = 0.2 + i * 0.55;
      });
    }
  }

  stopNow() {
    this.active = false;
    for (const c of this.comets) c.stop();
  }

  /** A solid arc that draws itself from a to b (used by games to join guess and answer). */
  drawLink(aDir, bDir, color = ACCENT) {
    const pts = arcPoints(aDir, bDir, []);
    const flat = [];
    for (const p of pts) flat.push(p.x, p.y, p.z);
    const geo = new LineGeometry();
    geo.setPositions(flat);
    const mat = new LineMaterial({ color, linewidth: 2.2, dashed: true, dashSize: 0, gapSize: 100, transparent: true, depthWrite: false });
    mat.resolution.copy(this.comets[0].mat.resolution);
    const line = new Line2(geo, mat);
    line.computeLineDistances();
    line.raycast = () => {};
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
    this.group.add(line);
    const link = { line, mat, len, t0: clock.t };
    (this.links ||= []).push(link);
    return link;
  }

  clearLinks() {
    for (const l of this.links || []) {
      this.group.remove(l.line);
      l.line.geometry.dispose();
      l.mat.dispose();
    }
    this.links = [];
  }

  resize(w, h) {
    for (const c of this.comets) c.mat.resolution.set(w, h);
    for (const l of this.links || []) l.mat.resolution.set(w, h);
  }

  update(dt) {
    for (const c of this.comets) c.update(dt);
    for (const l of this.links || []) {
      const k = clamp((clock.t - l.t0) / 1.1, 0, 1);
      l.mat.dashSize = l.len * (1 - (1 - k) ** 3) + 1e-4;
    }
    const a = clock.t * 0.16;
    this.orbiter.position.set(Math.cos(a) * this.orbitR, 0, Math.sin(a) * this.orbitR);
    this.orbiter.rotation.y = -a;
  }
}
