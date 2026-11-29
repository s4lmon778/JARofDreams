import * as THREE from 'three';
import { Tween, EASE } from '../util/anim.js';

const EARTH_KM = 6371;

/** Earth's layers with their real depths (km below the surface). */
export const LAYERS = [
  { name: 'Crust', from: 0, to: 35, temp: 'up to ~400 °C', state: 'solid rock', color: '#8E7C66' },
  { name: 'Upper mantle', from: 35, to: 660, temp: '500 – 900 °C', state: 'plastic rock', color: '#C98A57' },
  { name: 'Lower mantle', from: 660, to: 2890, temp: 'up to ~4,000 °C', state: 'solid, slowly flowing', color: '#B4593C' },
  { name: 'Outer core', from: 2890, to: 5150, temp: '4,000 – 5,000 °C', state: 'liquid iron-nickel', color: '#E8A33D' },
  { name: 'Inner core', from: 5150, to: 6371, temp: '~5,400 °C', state: 'solid iron-nickel', color: '#FF4F1A' },
];

/**
 * A wedge cut out of the planet toward the viewer. Two clipping planes remove
 * the quarter facing the camera, and half-rings fill both cut faces layer by layer.
 */
export class Cutaway {
  constructor(globe) {
    this.globe = globe;
    this.on = false;
    this.open = new Tween(0);
    this.group = new THREE.Group();
    this.group.visible = false;
    globe.root.add(this.group);
    this.planes = [new THREE.Plane(), new THREE.Plane()];
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
    this.faces = [];
    for (const L of LAYERS) {
      const rOut = 1 - L.from / EARTH_KM;
      const rIn = Math.max(0.0001, 1 - L.to / EARTH_KM);
      const mat = new THREE.MeshStandardMaterial({ color: L.color, roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
      for (let k = 0; k < 2; k++) {
        const m = new THREE.Mesh(new THREE.RingGeometry(rIn, rOut, 96, 1, -Math.PI / 2, Math.PI), mat);
        m.userData.face = k;
        this.group.add(m);
        this.faces.push(m);
      }
    }
  }

  materials() {
    const g = this.globe;
    const mats = [g.oceanMat, g.graticule.material];
    for (const v of g.views.values()) mats.push(v.top, v.topAlt, v.side, v.line);
    if (g.batch) mats.push(g.batch.top.material, g.batch.walls.material, g.batch.lines.material);
    return mats;
  }

  /** True if a world point sits inside the removed wedge. */
  clips(p) {
    return this.open.v > 0.02 && p.dot(this.a) > 0 && p.dot(this.b) > 0;
  }

  set(on) {
    if (on === this.on) return;
    this.on = on;
    if (on) {
      const cam = this.globe.camera.position.clone();
      const c = new THREE.Vector3(cam.x, 0, cam.z).normalize();
      if (!Number.isFinite(c.x)) c.set(0, 0, 1);
      this.c = c;
      this.group.visible = true;
      for (const m of this.materials()) {
        m.clippingPlanes = this.planes;
        m.clipIntersection = true;
        m.needsUpdate = true;
      }
      this.open.snap(0).to(1, 1.4, EASE.enter);
      // Look at the wedge from one side, so one cut face reads square-on and the shell stays visible.
      const view = c.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.5).add(new THREE.Vector3(0, 0.42, 0)).normalize();
      this.globe.flyTo(view, 3.7, 1.2);
    } else {
      this.open.to(0, 0.7, EASE.exit);
    }
  }

  update() {
    if (!this.group.visible) return;
    const k = this.open.step();
    // The wedge opens from a sliver to 90 degrees.
    const half = (Math.PI / 4) * k;
    const c = this.c;
    const up = new THREE.Vector3(0, 1, 0);
    this.a.copy(c).applyAxisAngle(up, Math.PI / 2 - half);
    this.b.copy(c).applyAxisAngle(up, -(Math.PI / 2 - half));
    // Removed region: p·a > 0 and p·b > 0 → planes with normals -a, -b.
    this.planes[0].set(this.a.clone().negate(), 0);
    this.planes[1].set(this.b.clone().negate(), 0);

    for (const m of this.faces) {
      // Face 0 lies in plane a and covers the b side; face 1 the reverse.
      const inPlane = m.userData.face === 0 ? this.a : this.b;
      const toward = m.userData.face === 0 ? this.b : this.a;
      const x = toward.clone().addScaledVector(inPlane, -toward.dot(inPlane)).normalize();
      const z = inPlane.clone().normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      m.matrix.makeBasis(x, y, z);
      m.matrixAutoUpdate = false;
      m.matrixWorldNeedsUpdate = true;
    }

    if (!this.on && this.open.done) {
      this.group.visible = false;
      for (const m of this.materials()) {
        m.clippingPlanes = null;
        m.needsUpdate = true;
      }
    }
  }

  /** Points on the cut face to hang the layer callouts from. */
  labelAnchors() {
    const out = [];
    const x = this.b.clone().addScaledVector(this.a, -this.b.dot(this.a)).normalize();
    LAYERS.forEach((L, i) => {
      const rOut = 1 - L.from / EARTH_KM;
      const rIn = 1 - L.to / EARTH_KM;
      const r = L.name === 'Crust' ? 0.997 : L.name === 'Inner core' ? 0.06 : (rOut + rIn) / 2;
      const ang = [46, 28, 8, -46, 14][i] * (Math.PI / 180);
      out.push({ layer: L, pos: x.clone().multiplyScalar(Math.cos(ang) * r).add(new THREE.Vector3(0, Math.sin(ang) * r, 0)) });
    });
    return out;
  }
}
