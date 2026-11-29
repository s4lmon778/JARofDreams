import * as THREE from 'three';
import { ll2v } from '../data/geo.js';
import { positionAt, periodMin } from '../services/sats.js';
import { sim } from '../util/simclock.js';
import { clamp } from '../util/anim.js';

const ACCENT = '#FF4F1A';

/**
 * Real altitudes span 400 km (ISS) to 35,786 km (geostationary). On a globe of radius 1
 * that would put the ISS inside the mountains and GOES far off screen, so altitude is
 * drawn on a log scale: low orbits skim just above the land, high orbits sit further out.
 */
export const altToR = (km) => 1.075 + 0.26 * Math.log10(1 + km / 400);

function model(kind) {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: '#E9E4D8', roughness: 0.45, metalness: 0.3 });
  const panel = new THREE.MeshStandardMaterial({ color: '#2B4C7E', roughness: 0.35, metalness: 0.5, emissive: '#0B1A33' });
  const gold = new THREE.MeshStandardMaterial({ color: '#D9A441', roughness: 0.35, metalness: 0.7 });
  if (kind === 'station') {
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.003, 0.003), body)); // truss
    for (const x of [-0.021, -0.012, 0.012, 0.021]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.0006, 0.022), panel);
      p.position.x = x;
      g.add(p);
    }
    const mod = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.018, 10), body);
    mod.rotation.x = Math.PI / 2;
    g.add(mod);
  } else {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.008), kind === 'telescope' ? body : gold);
    g.add(box);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.0005, 0.006), panel);
      p.position.x = s * 0.011;
      g.add(p);
    }
    if (kind === 'telescope') {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.013, 12), body);
      tube.rotation.x = Math.PI / 2;
      g.add(tube);
    }
  }
  // An invisible, larger shell so a tap doesn't need pixel precision.
  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  hit.userData.hit = true;
  g.add(hit);
  return g;
}

export class Fleet {
  constructor(globe) {
    this.globe = globe;
    this.group = new THREE.Group();
    globe.root.add(this.group);
    this.items = [];
    this.selected = null;
    this.follow = null;
    this.track = null;
    this.trackAt = 0;
    this.tether = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: ACCENT, dashSize: 0.006, gapSize: 0.005, transparent: true, opacity: 0.8 }));
    this.tether.visible = false;
    this.tether.raycast = () => {};
    this.group.add(this.tether);
    this.tmp = new THREE.Vector3();
  }

  setSats(sats) {
    for (const it of this.items) this.group.remove(it.obj);
    this.items = sats.map((s) => {
      const obj = model(s.kind);
      obj.userData.sat = s;
      obj.traverse((o) => { o.userData.sat = s; });
      this.group.add(obj);
      // A faint ring along the orbit, drawn from the elements once.
      const ring = this.orbitLine(s);
      return { sat: s, obj, ring, pos: new THREE.Vector3(), vel: new THREE.Vector3(), info: null };
    });
  }

  orbitLine(s) {
    const pts = [];
    const now = sim.now().getTime();
    const per = periodMin(s);
    const steps = 160;
    for (let i = 0; i <= steps; i++) {
      const p = positionAt(s, new Date(now + (i / steps) * per * 60000));
      if (!p) continue;
      // Orbit rings are drawn in the inertial sense: subtract Earth's spin so the ring closes.
      const lng = p.lng + (360 * (i / steps) * per) / 1436.07;
      pts.push(ll2v(p.lat, lng, altToR(p.alt)));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: s.kind === 'station' ? ACCENT : '#17212B', transparent: true, opacity: s.kind === 'station' ? 0.3 : 0.06 }));
    line.raycast = () => {};
    line.userData.t0 = now;
    this.group.add(line);
    return line;
  }

  pick(raycaster) {
    const hits = raycaster.intersectObjects(this.items.map((i) => i.obj), true);
    const h = hits.find((x) => x.object.userData.sat);
    return h ? this.items.find((i) => i.sat === h.object.userData.sat) : null;
  }

  select(item) {
    this.selected = item;
    this.trackAt = 0;
    if (this.track) { this.group.remove(this.track); this.track.geometry.dispose(); this.track = null; }
    this.tether.visible = !!item;
  }

  /** Ground track: where the satellite passes over for the last half orbit and the next full one. */
  buildTrack(item) {
    const s = item.sat;
    const now = sim.now().getTime();
    const per = periodMin(s);
    const pts = [];
    for (let m = -per * 0.5; m <= per * 1.0; m += per / 120) {
      const p = positionAt(s, new Date(now + m * 60000));
      if (p) pts.push(ll2v(p.lat, p.lng, this.globe.topR(p.lng, p.lat) + 0.006));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: ACCENT, dashSize: 0.012, gapSize: 0.008, transparent: true, opacity: 0.9 }));
    line.computeLineDistances();
    line.raycast = () => {};
    return line;
  }

  update() {
    const date = sim.now();
    const up = this.tmp;
    for (const it of this.items) {
      const p = positionAt(it.sat, date);
      if (!p) { it.obj.visible = false; continue; }
      it.obj.visible = true;
      it.info = p;
      const r = altToR(p.alt);
      const prev = it.pos.clone();
      ll2v(p.lat, p.lng, r, it.pos);
      if (prev.lengthSq() > 0) it.vel.subVectors(it.pos, prev);
      it.obj.position.copy(it.pos);
      // Panels face along the orbit, belly to the Earth.
      up.copy(it.pos).normalize();
      const fwd = it.vel.lengthSq() > 1e-14 ? it.vel.clone().normalize() : new THREE.Vector3(0, 1, 0);
      const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), fwd, up);
      it.obj.quaternion.setFromRotationMatrix(m);
      const s = this.follow === it ? 0.35 : 1;
      it.obj.scale.setScalar(s);
      // Keep the inertial orbit ring lined up with the spinning Earth.
      const spin = ((date.getTime() - it.ring.userData.t0) / 86164090) * Math.PI * 2;
      it.ring.rotation.y = -spin;
    }
    const sel = this.selected;
    if (sel?.info) {
      if (!this.track || performance.now() - this.trackAt > 20000) {
        if (this.track) { this.group.remove(this.track); this.track.geometry.dispose(); }
        this.track = this.buildTrack(sel);
        this.group.add(this.track);
        this.trackAt = performance.now();
      }
      if (!this.tether.visible) return;
      const ground = ll2v(sel.info.lat, sel.info.lng, this.globe.topR(sel.info.lng, sel.info.lat) + 0.004);
      this.tether.geometry.setFromPoints([sel.pos, ground]);
      this.tether.computeLineDistances();
    }
  }

  /** Camera pose for riding along: behind and above the satellite, looking ahead and down. */
  rideCamera(camera, k = 1) {
    const it = this.follow;
    if (!it || it.vel.lengthSq() < 1e-14) return false;
    const up = it.pos.clone().normalize();
    const fwd = it.vel.clone().normalize();
    // Chase view: above and behind, pitched ~30 degrees down so the planet fills the frame
    // and the station sits just below centre.
    const eye = it.pos.clone().addScaledVector(fwd, -0.06).addScaledVector(up, 0.045);
    const look = it.pos.clone().addScaledVector(fwd, 0.18).addScaledVector(up, -0.1);
    camera.position.lerp(eye, clamp(k, 0, 1));
    camera.up.copy(up);
    camera.lookAt(look);
    return true;
  }
}
