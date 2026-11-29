import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import ConicPolygonGeometry from 'three-conic-polygon-geometry';
import { geoGraticule10, geoContains } from 'd3-geo';
import { ll2v, v2ll } from '../data/geo.js';
import { cutIntoPieces } from '../data/pieces.js';
import { Tween, EASE, clock, clamp } from '../util/anim.js';
import { Satellites } from './satellites.js';
import { WeatherLayer } from './weatherLayer.js';
import { Cutaway } from './cutaway.js';
import { EXAG, terrainUniforms, patchTop, patchSide, patchOcean, patchMagma, buildCoverMask, faceted, setLite } from './terrain.js';
import { TIERS, ORDER, guessTier } from './quality.js';
import { Fleet } from './fleet.js';
import { UnitLayer } from './units.js';
import { GroundCam } from './groundcam.js';
import { LandBatch } from './landbatch.js';
import { sim, subsolar } from '../util/simclock.js';

// With real imagery on the land, these are tint multipliers: white shows the Earth as it is.
export const PALETTE = {
  ocean: new THREE.Color('#FFFFFF'),
  paper: new THREE.Color('#FFFFFF'),
  side: new THREE.Color('#FFFFFF'),
  ghost: new THREE.Color('#D6DCDE'),
  ghostSide: new THREE.Color('#C4CAC8'),
  ink: new THREE.Color('#17212B'),
  accent: new THREE.Color('#FF4F1A'),
};

// Light colour washes over the imagery, one per subregion inside a torn-down region.
const TINTS = ['#FFE7A3', '#B9F5C8', '#D6CCFF', '#FFC9BD', '#BEE3FF', '#F3FF9C', '#FFD0EE', '#A9F7EA'].map((c) => new THREE.Color(c));

export const R_BOTTOM = 0.962;
const PIT_FLOOR = 0.952; // how deep the hole goes when a block is ripped out (~300 km at map scale, exaggerated)
const PIT_RIM = 1.0012;
export const R_TOP = 1.024;
const CURVE_RES = 1.0; // degrees between vertices on land tops: enough to carry real mountain ranges
const PIT_RES = 3; // pits are walls and a molten floor: no relief to carry, so keep them cheap to build
const DEG = Math.PI / 180;

const _a = new THREE.Vector3();
const _off = new THREE.Vector3();
const _b = new THREE.Vector3();

/** Tangent push away from `from`, proportional to the angle between them (the exploded-view rule). */
function tangentPush(from, to, k, out) {
  const d = clamp(from.dot(to), -1, 1);
  out.copy(to).addScaledVector(from, -d);
  const len = out.length();
  if (len < 1e-6) return out.set(0, 0, 0);
  return out.multiplyScalar((Math.acos(d) * k) / len);
}

/** Line segments that follow the surface: each edge densified to under 2 degrees. `r` is a radius or (lng, lat) => radius. */
function ringSegments(rings, r) {
  const rad = typeof r === 'function' ? (v) => { const [lat, lng] = v2ll(v); return r(lng, lat); } : () => r;
  const pos = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      ll2v(ring[i][1], ring[i][0], 1, _a);
      ll2v(ring[i + 1][1], ring[i + 1][0], 1, _b);
      const n = Math.max(1, Math.ceil(_a.angleTo(_b) / (2 * DEG)));
      const r0 = rad(_a);
      let px = _a.x * r0, py = _a.y * r0, pz = _a.z * r0;
      for (let k = 1; k <= n; k++) {
        const v = _a.clone().lerp(_b, k / n).normalize();
        v.multiplyScalar(rad(v));
        pos.push(px, py, pz, v.x, v.y, v.z);
        px = v.x; py = v.y; pz = v.z;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

class CountryView {
  constructor(globe, c) {
    this.globe = globe;
    this.c = c;
    this.group = new THREE.Group();
    this.top = new THREE.MeshStandardMaterial({ color: PALETTE.paper, roughness: 0.92, metalness: 0 });
    this.topAlt = new THREE.MeshStandardMaterial({ color: PALETTE.paper, roughness: 0.92, metalness: 0 });
    this.side = new THREE.MeshStandardMaterial({ color: PALETTE.side, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    this.uDim = { value: 0 };
    for (const m of [this.top, this.topAlt, this.side]) m.userData.uDim = this.uDim;
    patchTop(this.top);
    patchTop(this.topAlt);
    patchSide(this.side);
    this.line = new THREE.LineBasicMaterial({ color: PALETTE.ink, transparent: true, opacity: 0.45 });
    this.tintColor = PALETTE.paper.clone();

    this.lift = new Tween(0); this.dim = new Tween(0); this.tint = new Tween(0);
    this.accent = new Tween(0); this.hover = new Tween(0); this.mark = new Tween(0);
    this.spread = new Tween(0);
    this.ox = new Tween(0); this.oy = new Tween(0); this.oz = new Tween(0);
    this.markKind = null;
    this.pulseAt = -10;
    this.inView = true;
    this.tweens = [this.lift, this.dim, this.tint, this.accent, this.hover, this.mark, this.spread, this.ox, this.oy, this.oz];

    this.landsGroup = new THREE.Group();
    const base = c.lands[0].dir;
    this.lands = c.lands.map((shape, i) => {
      const piece = this.makePiece(shape, this.top);
      if (i > 0) {
        tangentPush(base, shape.dir, 1.25, piece.push);
        piece.push.setLength(piece.push.length() + 0.035).addScaledVector(shape.dir, 0.02);
      }
      this.landsGroup.add(piece.group);
      return piece;
    });
    this.group.add(this.landsGroup);
    this.tiles = null;
    this.tilesGroup = null;
  }

  makePiece(shape, topMat) {
    // A closed block: walls, underside and a top that rises with the real terrain.
    const top = this.globe.topR;
    const raw = new ConicPolygonGeometry(shape.coords, R_BOTTOM, top, true, true, true, CURVE_RES);
    const g = raw.groups;
    if (g.length === 3 && g[0].start + g[0].count === g[1].start) {
      raw.clearGroups();
      raw.addGroup(g[0].start, g[0].count + g[1].count, 0);
      raw.addGroup(g[2].start, g[2].count, 1);
    }
    const geo = faceted(raw);
    const mesh = new THREE.Mesh(geo, [this.side, topMat]);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.view = this;
    const line = new THREE.LineSegments(ringSegments(shape.coords, (lng, lat) => top(lng, lat) + 0.0009), this.line);
    line.raycast = () => {};
    const group = new THREE.Group();
    group.add(mesh, line);
    this.globe.pickables.push(mesh);
    return { shape, mesh, line, group, push: new THREE.Vector3() };
  }

  /** The hole this country's block leaves: rock walls down to a lava floor. Built on first lift. */
  ensurePit() {
    if (this.pit) return this.pit;
    const g = new THREE.Group();
    for (const land of this.c.lands) {
      const geo = new ConicPolygonGeometry(land.coords, PIT_FLOOR, PIT_RIM, true, false, true, PIT_RES);
      const mesh = new THREE.Mesh(geo, [this.globe.pitWall, this.globe.pitFloor]);
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      g.add(mesh);
    }
    this.globe.root.add(g);
    this.pit = g;
    return g;
  }

  /** Builds the puzzle pieces the first time they are asked for. */
  ensureTiles() {
    if (this.tiles) return this.tiles;
    const shapes = cutIntoPieces(this.c);
    this.tilesGroup = new THREE.Group();
    this.tilesGroup.visible = false;
    this.tiles = shapes.map((shape) => {
      const alt = (shape.row + shape.col) % 2 === 1;
      const piece = this.makePiece(shape, alt ? this.topAlt : this.top);
      tangentPush(this.c.dir, shape.dir, 0.95, piece.push);
      piece.push.setLength(piece.push.length() + 0.014).addScaledVector(shape.dir, alt ? 0.022 : 0.008);
      this.tilesGroup.add(piece.group);
      return piece;
    });
    this.group.add(this.tilesGroup);
    return this.tiles;
  }

  showTiles(on) {
    if (on) this.ensureTiles();
    if (this.tilesGroup) this.tilesGroup.visible = on;
    this.landsGroup.visible = !on;
  }

  /** True when nothing about this country is changing, so its frame can be skipped. */
  settled() {
    for (const tw of this.tweens) if (!tw.done) return false;
    return clock.t - this.pulseAt > 1.5;
  }

  update(force = false) {
    if (!force && this.written && this.settled()) return;
    this.written = true;
    const t = clock.t;
    const p = clamp((t - this.pulseAt) / 1.4, 0, 1);
    const pulse = p > 0 && p < 1 ? Math.sin(Math.PI * p) : 0;
    const mark = this.mark.step();
    const hover = this.hover.step();
    const accent = this.accent.step();
    const dim = this.dim.step();
    this.uDim.value = dim;
    const tint = this.tint.step();
    const kind = this.markKind;

    const lift = this.lift.step() + this.globe.hoverLift * hover + (kind === 'guess' ? 0.03 : 0.07) * mark + 0.04 * pulse;
    this.group.position.set(this.ox.step(), this.oy.step(), this.oz.step()).addScaledVector(this.c.dir, lift);
    const offs = Math.abs(this.ox.v) + Math.abs(this.oy.v) + Math.abs(this.oz.v);
    const admin = this.globe.adminCountry === this.c;
    const out = lift > 0.004 || this.spread.v > 0.01 || offs > 0.002 || admin;
    if (out) this.ensurePit();
    if (this.pit) this.pit.visible = out && this.inView;
    // Resting or gently lifted countries live in the land batch; anything that moves
    // sideways, explodes, lifts high or glows uses its own meshes.
    this.active = admin || this.spread.v > 0.005 || mark > 0.005 || pulse > 0 || accent > 0.01 || !!this.tilesGroup?.visible;
    this.moved = lift > 0.012 || offs > 0.0005;
    this.group.visible = this.active && this.inView;

    const col = this.top.color.copy(PALETTE.paper).lerp(this.tintColor, 0.85 * tint).lerp(PALETTE.ghost, dim);
    col.lerp(PALETTE.accent, 0.1 * accent + (kind === 'answer' ? 0.6 : kind === 'option' ? 0.18 : 0) * mark + 0.55 * pulse);
    col.lerp(PALETTE.ink, 0.07 * hover + (kind === 'guess' ? 0.32 : 0) * mark);
    this.topAlt.color.copy(col).multiplyScalar(0.93);
    this.side.color.copy(PALETTE.side).lerp(PALETTE.ghostSide, dim).lerp(PALETTE.accent, 0.35 * pulse + (kind === 'answer' ? 0.4 : 0) * mark);
    this.line.color.copy(PALETTE.ink).lerp(PALETTE.accent, Math.max(accent, kind === 'answer' ? mark : 0));
    this.line.opacity = 0.42 * (1 - 0.72 * dim) + 0.5 * accent;
    _off.set(this.ox.v, this.oy.v, this.oz.v);
    this.globe.batch?.write(this.index, dim, this.active, hover, lift, col, _off);

    const caster = lift > 0.006 || this.spread.v > 0.01;
    if (caster !== this.caster) {
      this.globe.casters += caster ? 1 : this.caster ? -1 : 0;
      this.caster = caster;
      for (const p of this.lands) p.mesh.castShadow = caster;
      for (const p of this.tiles || []) p.mesh.castShadow = caster;
      // (hidden meshes don't render, so batched countries cast through the batch instead)
    }

    const s = this.spread.step();
    const set = this.tilesGroup?.visible ? this.tiles : this.lands;
    for (const piece of set) piece.group.position.copy(piece.push).multiplyScalar(s);
  }
}

export class Globe {
  constructor(container, atlas, terrain) {
    this.container = container;
    this.atlas = atlas;
    this.terrain = terrain;
    /** Radius of the land surface at a lng/lat: the block top plus exaggerated real elevation. */
    this.topR = (lng, lat) => R_TOP + EXAG * terrain.elevKm(lng, lat);
    terrainUniforms.uTop.value = R_TOP;
    this.pickables = [];
    this.handlers = { hover: [], click: [], interact: [], frame: [], quality: [] };
    this.frameNo = 0;
    this.satEvery = 1;
    this.labelEvery = 1;
    this.inset = new Tween(0);
    this.insetY = new Tween(0);
    this.flight = null;
    this.focus = { level: 'world', node: atlas.world, explode: 0.5 };

    // MSAA is expensive at high pixel ratios and barely visible there, so only use it on 1x screens.
    const dpr = window.devicePixelRatio || 1;
    const renderer = new THREE.WebGLRenderer({ antialias: dpr < 1.5, alpha: true, powerPreference: 'high-performance', stencil: false });
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.casters = 0;
    // How far a region pops up under the cursor (set from the Hover slider).
    this.hoverAmt = 0.4;
    this.hoverLift = 0.4 * 0.05;
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);
    camera.position.copy(ll2v(22, 15, 4.4));
    scene.add(camera);
    this.camera = camera;

    // Strong key light from the upper left with soft shadows, low fill: land blocks
    // cast onto the sea and lifted pieces cast onto the globe, so depth reads at a glance.
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9a8c, 0.8));
    const key = new THREE.DirectionalLight(0xffffff, 2.5);
    key.position.set(-2.4, 2.8, 2.2);
    key.castShadow = true;
    key.shadow.mapSize.set(1536, 1536);
    Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 0.1, far: 30 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.012;
    key.shadow.radius = 3;
    camera.add(key);
    this.key = key;
    const rim = new THREE.DirectionalLight(0xdff0ff, 0.9);
    rim.position.set(3, -1, -2);
    camera.add(rim);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 1.08;
    controls.maxDistance = 7;
    controls.zoomSpeed = 0.7;
    controls.autoRotateSpeed = 0.45;
    this.controls = controls;

    this.root = new THREE.Group();
    scene.add(this.root);

    this.oceanMat = new THREE.MeshStandardMaterial({ color: PALETTE.ocean, roughness: 0.4, metalness: 0 });
    buildCoverMask(atlas.countries.map((c) => c.feature));
    patchOcean(this.oceanMat);
    // A faceted icosphere: each triangle of sea is one flat colour (the low-poly look). Its
    // detail follows the quality tier (finer shows more of the real sea floor).
    this.ocean = new THREE.Mesh(faceted(new THREE.IcosahedronGeometry(1, 30)), this.oceanMat);
    this.oceanDetail = 30;
    this.ocean.receiveShadow = true;
    this.ocean.userData.ocean = true;
    this.root.add(this.ocean);

    const gratMat = new THREE.LineBasicMaterial({ color: PALETTE.ink, transparent: true, opacity: 0.08 });
    this.graticule = new THREE.LineSegments(ringSegments(geoGraticule10().coordinates, 1.0015), gratMat);
    this.graticule.raycast = () => {};
    this.root.add(this.graticule);


    // Shared by every pit: layered rock walls (seen from inside) and the lava floor.
    this.pitWall = new THREE.MeshStandardMaterial({ color: 0xc9b9a8, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    patchSide(this.pitWall);
    this.pitFloor = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    patchMagma(this.pitFloor);

    this.views = new Map();
    atlas.countries.forEach((c) => {
      const v = new CountryView(this, c);
      v.index = this.views.size;
      this.views.set(c.key, v);
      this.root.add(v.group);
    });
    this.batch = new LandBatch(this, [...this.views.values()]);
    // Bounding boxes per land piece, for the fast lat/lng pick.
    this.landBoxes = [];
    for (const v of this.views.values()) {
      for (const land of v.c.lands) {
        let a = Infinity, b = Infinity, c2 = -Infinity, d = -Infinity;
        for (const [x, y] of land.coords[0]) { if (x < a) a = x; if (y < b) b = y; if (x > c2) c2 = x; if (y > d) d = y; }
        this.landBoxes.push({ v, box: [a, b, c2, d] });
      }
    }

    this.satellites = new Satellites(this);
    this.fleet = new Fleet(this);
    this.groundcam = new GroundCam(this);
    this.riding = null;
    this.quality = 'auto';
    this.stats = { culled: 0, visible: 0 };
    this.weather = new WeatherLayer(this);
    this.cutaway = new Cutaway(this);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.hovered = null;
    this.bindEvents();

    this.frameTimes = [];
    this.warmFrames = 0;
    this.lockQuality = new URLSearchParams(location.search).has('hq');
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
    let saved = 'auto';
    try { saved = localStorage.getItem('jar.quality') || 'auto'; } catch { /* ignore */ }
    this.setQuality(this.lockQuality ? 'high' : saved, { persist: false });
  }

  on(name, fn) { this.handlers[name].push(fn); return () => (this.handlers[name] = this.handlers[name].filter((f) => f !== fn)); }
  emit(name, ...args) { for (const fn of this.handlers[name]) fn(...args); }
  view(node) { return node && this.views.get(node.key); }

  // ---------------------------------------------------------------- input
  bindEvents() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.emit('interact', 'pointer');
    });
    el.addEventListener('pointermove', (e) => {
      this.pendingHover = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointerleave', () => {
      this.pendingHover = null;
      this.setHovered(null);
      this.emit('hover', null);
    });
    el.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 650;
      down = null;
      if (moved < 6 && quick) this.emit('click', this.pick(e.clientX, e.clientY), e);
    });
    el.addEventListener('wheel', () => this.emit('interact', 'wheel'), { passive: true });
  }

  pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.weather.visible) {
      const bar = this.weather.pick(this.raycaster);
      if (bar) return { kind: 'bar', ...bar };
    }
    const sat = this.fleet.pick(this.raycaster);
    if (sat) return { kind: 'sat', item: sat };
    const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    // Only meshes on screen are worth ray-testing (lifted countries, official units).
    const candidates = this.pickables.filter((m) => {
      if (m.userData.unit) return shown(m);
      const v = m.userData.view;
      return v.inView && (v.active || v.moved) && m.parent.parent.visible;
    });
    const hits = this.raycaster.intersectObjects(candidates, false);
    for (const h of hits) {
      if (this.cutaway.on && this.cutaway.clips(h.point)) continue;
      const view = h.object.userData.view;
      if (h.object.userData.unit) return { kind: 'unit', unit: h.object.userData.unit, view, country: view.c, point: h.point };
      return { kind: 'country', view, country: view.c, point: h.point };
    }
    // Resting land is batched, so find the country under the ray by geography instead.
    const p = this.raycaster.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), R_TOP), new THREE.Vector3());
    if (!p) return null;
    if (this.cutaway.on && this.cutaway.clips(p)) return null;
    const [lat, lng] = v2ll(p);
    const v = this.viewAt(lat, lng);
    return v ? { kind: 'country', view: v, country: v.c, point: p } : { kind: 'ocean', point: p };
  }

  /** The country view at a point on the ground, or null over the sea. */
  viewAt(lat, lng) {
    for (const { v, box } of this.landBoxes) {
      if (lng < box[0] || lng > box[2] || lat < box[1] || lat > box[3]) continue;
      if (geoContains(v.c.feature, [lng, lat])) return v;
    }
    return null;
  }

  /** Hover glow for an official unit (state, county...) in the current breakdown. */
  setHoveredUnit(unit) {
    const piece = unit && this.layers ? [...this.layers.values()].map((L) => L.piece(unit)).find(Boolean) : null;
    if (this.hoveredUnit === piece) return;
    if (this.hoveredUnit) this.hoveredUnit.hover.to(0, 0.25, EASE.exit);
    this.hoveredUnit = piece;
    if (piece) piece.hover.to(1, 0.3, EASE.enter);
  }

  setHovered(view) {
    if (this.hovered === view) return;
    if (this.hovered) this.hovered.hover.to(0, 0.25, EASE.exit);
    this.hovered = view;
    if (view) view.hover.to(1, 0.3, EASE.enter);
    this.renderer.domElement.style.cursor = view ? 'pointer' : '';
  }

  // ---------------------------------------------------------------- teardown
  /**
   * One input drives the whole teardown: the focused node plus an explode amount 0..1.
   * Every country's lift, push, tint and dim is a function of those two.
   */
  setFocus(focus, { fly = true, dur = 1.35 } = {}) {
    const prev = this.focus;
    this.focus = { ...focus };
    const { level, node } = focus;
    const E = focus.explode ?? 0.5;
    const off = new THREE.Vector3();
    const tintIndex = new Map();
    if (level === 'region') node.children.forEach((s, i) => tintIndex.set(s.name, TINTS[i % TINTS.length]));
    if (level === 'subregion') node.members.forEach((c, i) => tintIndex.set(c.key, TINTS[i % TINTS.length]));

    for (const v of this.views.values()) {
      const c = v.c;
      let lift = 0, dim = 0, tint = 0, accent = 0, spread = 0;
      off.set(0, 0, 0);
      if (level === 'region') {
        if (c.region === node.name) {
          lift = 0.035 + 0.035 * E; tint = 1;
          tangentPush(node.dir, c.dir, 0.42 * E, off);
          v.tintColor.copy(tintIndex.get(c.subregion) || PALETTE.paper);
        } else { dim = 1; lift = -0.004; }
      } else if (level === 'subregion') {
        if (c.subregion === node.name && c.region === node.parent.name) {
          lift = 0.055 + 0.045 * E; tint = 1;
          tangentPush(node.dir, c.dir, 0.8 * E, off);
          v.tintColor.copy(tintIndex.get(c.key) || PALETTE.paper);
        } else if (c.region === node.parent.name) { dim = 0.45; }
        else { dim = 1; lift = -0.004; }
      } else if (level === 'country' || level === 'pieces') {
        if (c === node) { lift = 0.1 + 0.06 * E; accent = 1; spread = E; }
        else if (c.subregion === node.subregion) { dim = 0.4; }
        else { dim = 1; lift = -0.004; }
      } else if (level === 'admin') {
        const country = focus.country;
        if (c === country) { lift = 0.05; }
        else if (c.subregion === country.subregion) { dim = 0.55; }
        else { dim = 1; lift = -0.004; }
      }
      const d = 1.1;
      v.lift.to(lift, d); v.dim.to(dim, d); v.tint.to(tint, d); v.accent.to(accent, d * 0.8);
      v.ox.to(off.x, d); v.oy.to(off.y, d); v.oz.to(off.z, d);
      const tiles = level === 'pieces' && c === node;
      if (level === 'admin') { v.spread.to(0, 0.6); continue; }
      const wasTiles = v.tilesGroup?.visible || false;
      if (tiles !== wasTiles || (c === node && prev.node !== node)) {
        v.showTiles(tiles);
        v.spread.snap(0);
      }
      v.spread.to(spread, 1.2, EASE.enter);
    }
    if (level !== 'admin') this.setAdmin(null);
    if (fly) this.frame(node, level, E, dur);
  }

  /**
   * Official breakdown. `nodes` are the parents whose children are drawn (country first,
   * then each unit on the path); the deepest one is the live layer.
   *   mode 'parts': the deepest layer's children are pulled apart (explode).
   *   mode 'unit' : the deepest layer's `focus` child is lifted, its siblings fade back.
   * Higher layers keep their units in place, faded, with the path unit hidden (its own
   * layer is drawn instead), so the rest of the country stays as context.
   */
  setAdmin(st) {
    this.layers ||= new Map();
    if (!st || (this.adminCountry && this.adminCountry !== st.country)) {
      for (const L of this.layers.values()) L.dispose();
      this.layers.clear();
      if (this.adminCountry) {
        const v = this.views.get(this.adminCountry.key);
        v.landsGroup.visible = !(v.tilesGroup?.visible);
      }
      this.adminCountry = null;
      this.hoveredUnit = null;
      if (!st) return;
    }
    const cview = this.views.get(st.country.key);
    this.adminCountry = st.country;
    const want = new Set(st.nodes.map((n) => n.key));
    for (const [k, L] of this.layers) if (!want.has(k)) { L.dispose(); this.layers.delete(k); }
    st.nodes.forEach((n, depth) => {
      let L = this.layers.get(n.key);
      if (!L) { L = new UnitLayer(this, cview, n, n.children || []); this.layers.set(n.key, L); }
      const deepest = depth === st.nodes.length - 1;
      const next = st.nodes[depth + 1];
      for (const p of L.pieces) {
        if (next && p.u === next) { p.set({ shown: false }); continue; }
        if (deepest && st.mode === 'parts') p.set({ spread: st.explode, lift: 0.4 + 0.6 * st.explode });
        else if (deepest) p.set(p.u === st.focus ? { lift: 1, accent: 1 } : { dim: 0.3 });
        else p.set({ dim: Math.min(0.8, 0.5 + 0.12 * (st.nodes.length - 2 - depth)) });
      }
    });
    cview.landsGroup.visible = false;
    if (cview.tilesGroup) cview.tilesGroup.visible = false;
  }

  /** Camera distance so the focused node fills about 70% of the free view. */
  frame(node, level, E = 0.5, dur = 1.35) {
    const tanMin = this.freeTan();
    let dist, dir;
    if (level === 'world') {
      dist = 1.12 / Math.sin(Math.atan(tanMin * 0.82));
      dir = this.camera.position.clone().normalize();
      dir.y = clamp(dir.y, -0.25, 0.45);
    } else {
      const admin = level === 'admin';
      const a = Math.min(Math.PI / 2, node.angRadius * (1 + 0.55 * E) + (admin ? 0.006 : 0.035));
      const r = admin ? 1.08 : 1.05 + (level === 'country' || level === 'pieces' ? 0.17 : level === 'subregion' ? 0.1 : 0.07);
      dist = r * Math.cos(a) + (r * Math.sin(a)) / (tanMin * 0.74);
      dir = node.dir.clone();
      if (admin) dist = Math.max(dist, 1.13);
    }
    this.flyTo(dir, clamp(dist, level === 'admin' ? 1.13 : 1.6, 5.2), dur);
  }

  /** tan of the half-angle of the free view (canvas minus panel or sheet), smaller axis. */
  freeTan() {
    const { w, h } = this.size;
    const px = this.inset.b, py = this.insetY.b;
    const tanV = Math.tan((this.camera.fov / 2) * DEG);
    return (tanV * Math.max(200, Math.min(h - py, w - px))) / (h + py);
  }

  flyTo(dir, dist, dur = 1.35) {
    const to = dir.clone().normalize();
    to.y = clamp(to.y, -0.94, 0.94);
    to.normalize();
    const from = this.camera.position.clone();
    const fromDir = from.clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(fromDir, to);
    this.flight = { fromDir, q, d0: from.length(), d1: dist, t0: clock.t, dur };
    this.controls.enabled = false;
  }

  /** Lifts or tints countries for games. kind: 'answer' | 'guess' | 'option' | null */
  mark(country, kind) {
    const v = this.views.get(country.key);
    if (!v) return;
    if (kind) { v.markKind = kind; v.mark.to(1, 0.7, EASE.enter); }
    else v.mark.to(0, 0.45, EASE.exit);
  }

  clearMarks() { for (const v of this.views.values()) if (v.mark.b) v.mark.to(0, 0.45, EASE.exit); }

  pulse(country) {
    const v = this.views.get(country.key);
    if (v) v.pulseAt = clock.t;
  }

  /** Free space taken by the side panel (px, right) or bottom sheet (py, bottom). */
  setInset(px, py = 0) {
    this.inset.to(px, 0.6, EASE.move);
    this.insetY.to(py, 0.6, EASE.move);
  }

  /** World-space point just above a node's surface, following its teardown offset. */
  anchor(node, out = new THREE.Vector3(), extra = 0.012) {
    if (node.kind === 'unit') {
      const v = this.views.get(node.country.key);
      out.copy(node.dir).multiplyScalar(this.topR(node.centroid[0], node.centroid[1]) + extra).add(v.group.position);
      const piece = this.layers ? [...this.layers.values()].map((L) => L.piece(node)).find((p) => p && p.shown) : null;
      if (piece) out.add(piece.group.position);
      return out;
    }
    if (node.kind === 'country') {
      const v = this.views.get(node.key);
      return out.copy(node.dir).multiplyScalar(this.topR(node.centroid[0], node.centroid[1]) + extra).add(v.group.position);
    }
    let lift = 0;
    const lv = node.members?.length ? this.views.get(node.members[0].key) : null;
    if (lv) lift = Math.max(0, lv.lift.v);
    return out.copy(node.dir).multiplyScalar(R_TOP + extra + lift);
  }

  /** Projects a world point to CSS pixels; `visible` is false past the horizon. */
  toScreen(p) {
    const cam = this.camera.position;
    const camLen = cam.length();
    const pl = p.length();
    const facing = (p.x * cam.x + p.y * cam.y + p.z * cam.z) / (pl * camLen);
    const horizon = 1 / camLen;
    const v = p.clone().project(this.camera);
    const { w, h } = this.size;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, visible: facing > horizon * (1 / pl) - 0.02 && v.z < 1, facing };
  }

  // ---------------------------------------------------------------- loop
  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.applyView();
    this.satellites.resize(w * this.renderer.getPixelRatio(), h * this.renderer.getPixelRatio());
  }

  applyView() {
    const { w, h } = this.size;
    const px = this.inset.v;
    const py = this.insetY.v;
    this.camera.aspect = (w + px) / (h + py);
    if (px > 0.5 || py > 0.5) this.camera.setViewOffset(w + px, h + py, px, py, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.lastInset = px + py * 1000;
  }

  async warm() {
    // Shaders for things that are hidden at start (a lifted country's own meshes, a pit)
    // would otherwise compile the first time they appear - a visible stall on slow devices.
    const v = this.views.values().next().value;
    v.ensurePit();
    const was = [v.group.visible, v.pit.visible];
    v.group.visible = true; v.pit.visible = true;
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      this.renderer.compile(this.scene, this.camera);
    }
    [v.group.visible, v.pit.visible] = was;
  }

  start() {
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      clock.dt = dt;
      clock.t += dt;
      this.tick(dt);
      this.adapt(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  tick(dt) {
    this.inset.step();
    this.insetY.step();
    if (Math.abs(this.inset.v + this.insetY.v * 1000 - this.lastInset) > 0.1) this.applyView();

    if (this.riding) {
      // Ride-along: ease the camera onto the satellite, then stay with it.
      // Real-time ease onto the satellite (not frame-count based, so slow GPUs arrive on time).
      const k = Math.min(1, (performance.now() - this.riding.t0) / 1400);
      this.fleet.update();
      this.fleet.rideCamera(this.camera, k < 1 ? 1 - Math.exp(-dt * 5) : 1);
    } else if (this.flight) {
      const f = this.flight;
      const k = clamp((clock.t - f.t0) / f.dur, 0, 1);
      const e = EASE.move(k);
      const q = new THREE.Quaternion().slerp(f.q, e);
      const dir = f.fromDir.clone().applyQuaternion(q);
      this.camera.position.copy(dir).multiplyScalar(f.d0 + (f.d1 - f.d0) * e);
      this.camera.lookAt(0, 0, 0);
      if (k >= 1) {
        this.flight = null;
        this.controls.enabled = true;
        this.controls.update();
      }
    } else {
      const d = this.camera.position.length();
      this.controls.rotateSpeed = clamp((d - 1) / 3, 0.07, 0.6);
      this.controls.update();
    }

    if (this.pendingHover) {
      const hit = this.pick(this.pendingHover.x, this.pendingHover.y);
      this.setHovered(hit?.kind === 'country' ? hit.view : null);
      this.setHoveredUnit(hit?.kind === 'unit' ? hit.unit : null);
      if (hit?.kind === 'unit') this.renderer.domElement.style.cursor = 'pointer';
      this.emit('hover', hit, this.pendingHover);
      this.pendingHover = null;
    }

    terrainUniforms.uTime.value = clock.t;
    const sun = subsolar(sim.now());
    ll2v(sun.lat, sun.lng, 1, terrainUniforms.uSun.value);
    this.frameNo++;
    if (!this.riding && this.frameNo % this.satEvery === 0) this.fleet.update();
    const rideItem = this.riding && this.fleet.follow;
    if (rideItem?.info && rideItem.vel.lengthSq() > 1e-14) {
      const fwd = rideItem.vel.clone().normalize();
      this.groundcam.update((d) => v2ll(rideItem.pos.clone().addScaledVector(fwd, d)));
    } else this.groundcam.update(null);
    this.cull();
    for (const v of this.views.values()) if (v.inView) v.update();
    if (this.layers) for (const L of this.layers.values()) L.update();
    this.batch.flush();
    // Shadows: the batch only casts while something is lifted, so at rest the shadow pass is empty.
    const live = this.casters > 0 || (this.layers && this.layers.size > 0);
    this.batch.top.castShadow = this.batch.walls.castShadow = live;
    this.satellites.update(dt);
    this.weather.update(dt);
    this.cutaway.update(dt);
    this.emit('frame', dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Horizon culling: the far side of the planet is hidden behind the ocean sphere, so
   * skip drawing it. Typically halves the draw calls; close up (riding a satellite) far more.
   */
  cull() {
    const cam = this.camera.position;
    const d = cam.length();
    const camDir = _a.copy(cam).normalize();
    const horizon = Math.acos(Math.min(1, 1.05 / d));
    let vis = 0;
    for (const v of this.views.values()) {
      const lifted = v.lift.v > 0.05 || v.spread.v > 0.05 || v.mark.v > 0.05;
      const ang = Math.acos(clamp(camDir.dot(v.c.dir), -1, 1));
      const show = this.cutaway.on || ang < horizon + v.c.angRadius + (lifted ? 0.5 : 0.12);
      if (show !== v.inView) {
        v.inView = show;
        if (show) v.update(true);
        else { v.group.visible = false; if (v.pit) v.pit.visible = false; }
      }
      if (show) vis++;
    }
    this.stats.visible = vis;
    this.stats.culled = this.views.size - vis;
  }

  startRide(item) {
    this.fleet.follow = item;
    this.riding = { t0: performance.now() };
    this.groundcam.start();
    this.fleet.tether.visible = false;
    this.flight = null;
    this.controls.enabled = false;
    this.controls.autoRotate = false;
  }

  stopRide() {
    if (!this.riding) return;
    this.riding = null;
    this.groundcam.stop();
    this.fleet.follow = null;
    this.fleet.tether.visible = !!this.fleet.selected;
    this.camera.up.set(0, 1, 0);
    const dir = this.camera.position.clone().normalize();
    this.camera.position.copy(dir).multiplyScalar(2.2);
    this.camera.lookAt(0, 0, 0);
    this.controls.enabled = true;
    this.controls.update();
    this.flyTo(dir, 3.2, 1.2);
  }

  /** 'auto' | 'low' | 'medium' | 'high'. Auto starts from a device guess and then adapts. */
  setQuality(mode, { persist = true } = {}) {
    if (!['auto', ...ORDER].includes(mode)) mode = 'auto';
    this.quality = mode;
    if (persist) { try { localStorage.setItem('jar.quality', mode); } catch { /* ignore */ } }
    this.applyTier(mode === 'auto' ? guessTier(this.renderer) : mode, true);
  }

  applyTier(name, resetPr) {
    const T = TIERS[name];
    this.tier = name;
    this.setShadows(T.shadows);
    if (T.map && this.key.shadow.mapSize.x !== T.map) {
      this.key.shadow.mapSize.set(T.map, T.map);
      if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; }
    }
    setLite(T.lite);
    if (this.ocean && T.sea !== this.oceanDetail) {
      this.ocean.geometry.dispose();
      this.ocean.geometry = faceted(new THREE.IcosahedronGeometry(1, T.sea));
      this.oceanDetail = T.sea;
    }
    this.fleet.setRings(T.rings);
    this.satellites.maxComets = T.comets;
    this.satEvery = T.satEvery;
    this.labelEvery = T.labelEvery;
    const dpr = window.devicePixelRatio || 1;
    this.prCap = Math.min(dpr, T.cap);
    this.prMin = Math.min(this.prCap, T.min);
    this.prCeil = this.prCap;
    this.goodWindows = 0;
    const pr = this.renderer.getPixelRatio();
    if (resetPr || pr > this.prCap) { this.renderer.setPixelRatio(this.prCap); this.resize(); }
    this.emit('quality', name);
  }

  setShadows(on) {
    if (this.renderer.shadowMap.enabled === on) return;
    this.renderer.shadowMap.enabled = on;
    this.key.castShadow = on;
    this.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
  }

  /**
   * Auto quality: dynamic resolution. Every 60 frames, look at the MEDIAN frame time (so a
   * one-off stall doesn't count). Too slow: lower the render resolution in steps, and once at
   * the tier's floor drop a tier. Comfortably fast for a few windows: raise it again, but never
   * back to a resolution that already proved too slow.
   */
  adapt(dt) {
    if (this.quality !== 'auto' || this.lockQuality) return;
    if (++this.warmFrames < 120) return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 60) return;
    const med = this.frameTimes.slice().sort((a, b) => a - b)[30];
    this.frameTimes.length = 0;
    const pr = this.renderer.getPixelRatio();
    const set = (v) => { this.renderer.setPixelRatio(Math.round(v * 100) / 100); this.resize(); };
    if (med > 1 / 48) {
      this.goodWindows = 0;
      if (pr > this.prMin + 0.01) {
        this.prCeil = Math.min(this.prCeil, pr - 0.05);
        set(Math.max(this.prMin, pr - 0.15));
      } else {
        const i = ORDER.indexOf(this.tier);
        if (i > 0) this.applyTier(ORDER[i - 1], false);
      }
    } else if (med < 1 / 56) {
      if (++this.goodWindows >= 4 && pr < this.prCeil - 0.01) {
        set(Math.min(this.prCeil, pr + 0.1));
        this.goodWindows = 0;
      }
    } else this.goodWindows = 0;
  }
}
