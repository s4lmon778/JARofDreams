import * as THREE from 'three';
import { ll2v } from '../data/geo.js';
import { Tween, EASE } from '../util/anim.js';
import { R_TOP } from './globe.js';

// Temperature ramp: cold blue → pale → warm sand → hot orange.
const STOPS = [
  [-25, new THREE.Color('#2F5E9E')],
  [0, new THREE.Color('#8FB3CC')],
  [14, new THREE.Color('#E9DFC4')],
  [24, new THREE.Color('#F2B15E')],
  [36, new THREE.Color('#E5481B')],
];

export function tempColor(t, out = new THREE.Color()) {
  if (t <= STOPS[0][0]) return out.copy(STOPS[0][1]);
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i][0]) {
      const k = (t - STOPS[i - 1][0]) / (STOPS[i][0] - STOPS[i - 1][0]);
      return out.copy(STOPS[i - 1][1]).lerp(STOPS[i][1], k);
    }
  }
  return out.copy(STOPS[STOPS.length - 1][1]);
}

export const tempHeight = (t) => 0.01 + Math.max(0, Math.min(1, (t + 25) / 65)) * 0.11;

/** Live temperature columns standing on every capital. */
export class WeatherLayer {
  constructor(globe) {
    this.globe = globe;
    this.entries = [];
    this.mesh = null;
    this.grow = new Tween(0);
    this.visible = false;
    this.dummy = new THREE.Object3D();
    this.up = new THREE.Vector3(0, 1, 0);
  }

  setData(entries) {
    this.entries = entries.filter((e) => Number.isFinite(e.temp));
    if (this.mesh) {
      this.globe.root.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const geo = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.entries.length);
    this.mesh.visible = this.visible;
    this.mesh.castShadow = true;
    const col = new THREE.Color();
    this.entries.forEach((e, i) => {
      e.dir = ll2v(e.lat, e.lon);
      e.height = tempHeight(e.temp);
      this.mesh.setColorAt(i, tempColor(e.temp, col));
    });
    this.globe.root.add(this.mesh);
    this.layout(this.grow.v);
  }

  layout(g) {
    if (!this.mesh) return;
    const d = this.dummy;
    this.entries.forEach((e, i) => {
      d.position.copy(e.dir).multiplyScalar(this.globe.topR(e.lon, e.lat) - 0.004);
      d.quaternion.setFromUnitVectors(this.up, e.dir);
      d.scale.set(0.0048, Math.max(1e-4, e.height * g), 0.0048);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.computeBoundingSphere();
  }

  show(on) {
    this.visible = on;
    this.grow.to(on ? 1 : 0, on ? 1.1 : 0.4, on ? EASE.enter : EASE.exit);
    if (on && this.mesh) this.mesh.visible = true;
  }

  pick(raycaster) {
    if (!this.mesh || !this.mesh.visible) return null;
    const hit = raycaster.intersectObject(this.mesh, false)[0];
    if (!hit || hit.instanceId == null) return null;
    return { entry: this.entries[hit.instanceId], point: hit.point };
  }

  update() {
    if (!this.mesh) return;
    if (!this.grow.done) {
      const g = this.grow.step();
      this.layout(g);
      if (!this.visible && this.grow.done) this.mesh.visible = false;
    }
  }
}
