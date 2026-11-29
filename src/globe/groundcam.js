import * as THREE from 'three';
import { ll2v } from '../data/geo.js';
import { sim } from '../util/simclock.js';
import { terrainUniforms } from './terrain.js';
import { clock } from '../util/anim.js';

// Real satellite camera imagery for the ground under a ride-along, from NASA GIBS
// (keyless, CORS-enabled): yesterday's true-colour pass by the VIIRS camera on
// NOAA-20, or the MODIS camera on Terra if that fails. Both satellites are in the fleet.
const WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const LAYERS = [
  { id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', label: 'VIIRS camera · NOAA-20' },
  { id: 'MODIS_Terra_CorrectedReflectance_TrueColor', label: 'MODIS camera · Terra' },
];
// Two layers: a sharp one around the satellite and a wide, coarser one that reaches to the
// horizon ahead, so the view isn't real imagery up close and bare globe beyond.
const TIERS = [
  { name: 'wide', half: 26, px: 1024, ahead: 0.24, every: 0.35, order: 1, offset: -1, segs: 64 },
  { name: 'near', half: 7, px: 1024, ahead: 0.07, every: 0.45, order: 2, offset: -2, segs: 56 },
];

const VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vObj;
  void main() { vUv = uv; vObj = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = /* glsl */ `
  uniform sampler2D map; uniform float fade; uniform vec3 uSun; uniform float uNightOn;
  varying vec2 vUv; varying vec3 vObj;
  void main() {
    vec3 c = texture2D(map, vUv).rgb;
    vec2 e = min(vUv, 1.0 - vUv);
    float edge = smoothstep(0.0, 0.12, min(e.x, e.y));
    float night = uNightOn * smoothstep(0.06, -0.16, dot(normalize(vObj), uSun));
    c = mix(c, c * vec3(0.06, 0.08, 0.18), night);
    gl_FragColor = vec4(c, edge * fade);
    #include <colorspace_fragment>
  }`;

export class GroundCam {
  constructor(globe) {
    this.globe = globe;
    this.patches = [];
    this.state = TIERS.map(() => ({ center: null, loading: false }));
    this.current = null; // { url, label, date, lat, lng } of the sharp layer
  }

  date() {
    const d = new Date(sim.now().getTime() - 86400000);
    return d.toISOString().slice(0, 10);
  }

  url(layer, lat, lng, date, tier) {
    const HALF = tier.half;
    const hw = Math.min(70, HALF / Math.max(0.25, Math.cos((lat * Math.PI) / 180)));
    const minLat = Math.max(-90, lat - HALF), maxLat = Math.min(90, lat + HALF);
    // Keep the box inside -180..180 (the map service won't wrap): slide it rather than skip it.
    let minLng = lng - hw, maxLng = lng + hw;
    if (minLng < -180) { maxLng = Math.min(180, maxLng - (minLng + 180)); minLng = -180; }
    if (maxLng > 180) { minLng = Math.max(-180, minLng - (maxLng - 180)); maxLng = 180; }
    const h = tier.px, w = Math.round(Math.min(2048, (h * (maxLng - minLng)) / (maxLat - minLat)));
    return {
      url: `${WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=${layer.id}&SRS=EPSG:4326&BBOX=${minLng.toFixed(3)},${minLat.toFixed(3)},${maxLng.toFixed(3)},${maxLat.toFixed(3)}&WIDTH=${w}&HEIGHT=${h}&FORMAT=image/jpeg&TIME=${date}`,
      box: { minLat, maxLat, minLng, maxLng },
    };
  }

  /**
   * Called every frame while riding. `aheadAt(d)` gives the ground point d (globe units) ahead
   * of the satellite; each layer is centred a little ahead, where the camera is looking.
   */
  update(aheadAt) {
    if (aheadAt && this.active) {
      TIERS.forEach((tier, i) => {
        const st = this.state[i];
        if (st.loading) return;
        const [lat, lng0] = aheadAt(tier.ahead);
        const lng = ((lng0 + 540) % 360) - 180;
        let dl = st.center ? Math.abs(lng - st.center.lng) : 0;
        if (dl > 180) dl = 360 - dl;
        const far = !st.center || Math.hypot(lat - st.center.lat, dl * Math.cos((lat * Math.PI) / 180)) > tier.half * tier.every;
        if (far) this.load(i, lat, lng, 0);
      });
    }
    for (const p of this.patches) {
      p.fade = Math.min(1, p.fade + clock.dt * (p.dying ? -1.5 : 1.2));
      p.mesh.material.uniforms.fade.value = Math.max(0, p.dying ? p.fade : p.fade);
    }
    this.patches = this.patches.filter((p) => {
      if (p.dying && p.fade <= 0) { this.globe.root.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh.material.uniforms.map.value.dispose(); p.mesh.material.dispose(); return false; }
      return true;
    });
  }

  load(ti, lat, lng, layerIndex) {
    const tier = TIERS[ti], st = this.state[ti];
    const layer = LAYERS[layerIndex];
    if (!layer) {
      // Neither camera has this spot: don't retry it every frame.
      st.loading = false; st.center = { lat, lng };
      return;
    }
    st.loading = true;
    const date = this.date();
    const { url, box } = this.url(layer, lat, lng, date, tier);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      st.loading = false;
      if (!this.active) return;
      st.center = { lat, lng };
      this.addPatch(img, box, ti);
      if (tier.name === 'near') this.current = { url, label: layer.label, date, lat, lng };
    };
    img.onerror = () => this.load(ti, lat, lng, layerIndex + 1);
    img.src = url;
  }

  addPatch(img, box, ti) {
    const g = this.globe;
    const tier = TIERS[ti];
    const N = tier.segs;
    const pos = [], uv = [], idx = [];
    const v = new THREE.Vector3();
    const M = N + 1;
    const at = (i, j) => {
      const lng = box.minLng + (i / N) * (box.maxLng - box.minLng);
      return [box.minLat + (j / N) * (box.maxLat - box.minLat), ((lng + 540) % 360) - 180];
    };
    // Height of what's underneath at each grid point: the top of a land block where a country
    // is (the same shapes the blocks are built from), sea level elsewhere.
    const raw = new Float32Array(M * M);
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) {
        const [lat, lng] = at(i, j);
        raw[j * M + i] = g.viewAt(lat, lng) ? g.topR(lng, lat) : 1.0;
      }
    }
    // Drape as one smooth sheet that never dips below anything nearby: take the highest point
    // around each vertex (so block tops between vertices and coastal cliffs stay underneath),
    // then soften it so coasts become gentle slopes instead of spikes.
    const hi = new Float32Array(M * M);
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) {
        let m = 0;
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
          const jj = Math.min(M - 1, Math.max(0, j + dj)), ii = Math.min(M - 1, Math.max(0, i + di));
          m = Math.max(m, raw[jj * M + ii]);
        }
        hi[j * M + i] = m;
      }
    }
    const height = (i, j) => {
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const jj = j + dj, ii = i + di;
        if (jj < 0 || ii < 0 || jj >= M || ii >= M) continue;
        s += hi[jj * M + ii]; n++;
      }
      // Never below this cell's own max, whatever the softening did.
      return Math.max(s / n, raw[j * M + i]) + 0.003 + (ti ? 0.0008 : 0);
    };
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const u = i / N, t = j / N;
        const [lat, wrapped] = at(i, j);
        const r = Math.max(height(i, j), hi[j * M + i] + 0.0015);
        ll2v(lat, wrapped, r, v);
        pos.push(v.x, v.y, v.z);
        uv.push(u, t);
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        idx.push(a, b, d, a, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, fade: { value: 0 }, uSun: terrainUniforms.uSun, uNightOn: terrainUniforms.uNightOn },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: tier.offset, polygonOffsetUnits: tier.offset,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = tier.order;
    mesh.raycast = () => {};
    g.root.add(mesh);
    for (const p of this.patches) if (p.tier === ti) p.dying = true;
    this.patches.push({ mesh, fade: 0, dying: false, tier: ti });
  }

  start() { this.active = true; this.state = TIERS.map(() => ({ center: null, loading: false })); }

  stop() {
    this.active = false;
    this.current = null;
    for (const p of this.patches) p.dying = true;
  }
}
