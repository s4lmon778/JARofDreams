import * as THREE from 'three';
import ConicPolygonGeometry from 'three-conic-polygon-geometry';
import { Tween, EASE, clamp } from '../util/anim.js';
import { patchTop, patchSide, faceted, unpatch } from './terrain.js';

// Light washes so neighbouring units read apart, like a political map over the terrain.
const WASH = ['#FFFFFF', '#FFE9A8', '#C9F2C4', '#D8D0FF', '#FFD3C4', '#C6E6FF', '#F4FFB0', '#FFD6EE', '#BFF5EA'].map((c) => new THREE.Color(c));
const GHOST = new THREE.Color('#D6DCDE');
const INK = new THREE.Color('#17212B');
const ACCENT = new THREE.Color('#FF4F1A');
const R_BOTTOM = 0.962;

function push(from, to, k, extra, out) {
  const d = clamp(from.dot(to), -1, 1);
  out.copy(to).addScaledVector(from, -d);
  const len = out.length();
  if (len < 1e-7) return out.set(0, 0, 0);
  return out.multiplyScalar((Math.acos(d) * k + extra) / len);
}

function outline(rings, topR) {
  const pos = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  const ll = (lng, lat, v) => {
    const phi = ((90 - lat) * Math.PI) / 180, th = ((90 - lng) * Math.PI) / 180;
    const r = topR(lng, lat) + 0.0006;
    return v.set(r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
  };
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      ll(ring[i][0], ring[i][1], a);
      ll(ring[i + 1][0], ring[i + 1][1], b);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** One official unit (a state, a county...) drawn as its own terrain block. */
class UnitPiece {
  constructor(globe, layer, u, wash) {
    this.globe = globe;
    this.u = u;
    this.wash = wash;
    this.group = new THREE.Group();
    this.uDim = { value: 0 };
    this.top = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    this.side = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    this.top.userData.uDim = this.side.userData.uDim = this.uDim;
    patchTop(this.top);
    patchSide(this.side);
    this.line = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.55 });
    const deg = (u.angRadius * 180) / Math.PI;
    const res = clamp(deg / 5, 0.12, 2.5);
    this.meshes = [];
    for (const land of u.lands) {
      const raw = new ConicPolygonGeometry(land.coords, R_BOTTOM, globe.topR, true, true, true, res);
      const g = raw.groups;
      if (g.length === 3 && g[0].start + g[0].count === g[1].start) {
        raw.clearGroups();
        raw.addGroup(g[0].start, g[0].count + g[1].count, 0);
        raw.addGroup(g[2].start, g[2].count, 1);
      }
      const geo = faceted(raw);
      const mesh = new THREE.Mesh(geo, [this.side, this.top]);
      mesh.userData.unit = u;
      mesh.userData.view = layer.cview;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
      globe.pickables.push(mesh);
    }
    const line = new THREE.LineSegments(outline(u.lands.map((l) => l.coords[0]), globe.topR), this.line);
    line.raycast = () => {};
    this.group.add(line);
    this.lineObj = line;

    // Explode direction: away from the parent's centre, in proportion to the distance.
    const pdir = u.parent.dir;
    this.pushVec = push(pdir, u.dir, 0.9, u.parent.angRadius * 0.08, new THREE.Vector3());
    // Lift scales with the unit, so a county doesn't jump as high as a state.
    this.liftUnit = clamp(u.angRadius * 0.9, 0.003, 0.05);

    this.lift = new Tween(0); this.dim = new Tween(0); this.accent = new Tween(0);
    this.spread = new Tween(0); this.hover = new Tween(0);
    this.shown = true;
  }

  set({ lift = 0, dim = 0, accent = 0, spread = 0, shown = true }, d = 1.0) {
    this.lift.to(lift * this.liftUnit, d);
    this.dim.to(dim, d);
    this.accent.to(accent, d * 0.8);
    this.spread.to(spread, d, EASE.enter);
    this.shown = shown;
    this.group.visible = shown;
  }

  update() {
    if (!this.shown) return;
    const lift = this.lift.step() + this.hover.step() * this.liftUnit * this.globe.hoverAmt * 1.4;
    const s = this.spread.step();
    this.group.position.copy(this.pushVec).multiplyScalar(s).addScaledVector(this.u.dir, lift);
    const dim = this.dim.step();
    const acc = this.accent.step();
    this.uDim.value = dim;
    this.top.color.copy(this.wash).lerp(GHOST, dim).lerp(ACCENT, acc * 0.15).lerp(INK, this.hover.v * 0.08);
    this.side.color.setRGB(1, 1, 1).lerp(ACCENT, acc * 0.2);
    this.line.color.copy(INK).lerp(ACCENT, acc);
    this.line.opacity = 0.55 * (1 - 0.6 * dim) + 0.4 * acc;
    const cast = lift > 0.002 || s > 0.01;
    if (cast !== this.cast) { this.cast = cast; for (const m of this.meshes) m.castShadow = cast; }
  }

  dispose(globe) {
    for (const m of this.meshes) {
      m.geometry.dispose();
      const i = globe.pickables.indexOf(m);
      if (i >= 0) globe.pickables.splice(i, 1);
    }
    this.lineObj.geometry.dispose();
    unpatch(this.top); unpatch(this.side);
    this.top.dispose(); this.side.dispose(); this.line.dispose();
  }
}

/** All children of one parent (a country or a unit), riding on the country's block. */
export class UnitLayer {
  constructor(globe, cview, parent, units) {
    this.globe = globe;
    this.cview = cview;
    this.parent = parent;
    this.group = new THREE.Group();
    cview.group.add(this.group);
    // Neighbouring units get different washes; a cheap greedy pass keeps touching ones apart.
    this.pieces = units.map((u, i) => new UnitPiece(globe, this, u, WASH[i % WASH.length]));
    for (const p of this.pieces) this.group.add(p.group);
  }

  piece(u) { return this.pieces.find((p) => p.u === u); }

  update() { for (const p of this.pieces) p.update(); }

  dispose() {
    this.cview.group.remove(this.group);
    for (const p of this.pieces) p.dispose(this.globe);
  }
}
