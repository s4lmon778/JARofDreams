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
const HALF = 7; // degrees of latitude either side of the patch centre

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
    this.center = null;
    this.loading = false;
    this.current = null; // { url, label, date, lat, lng }
  }

  date() {
    const d = new Date(sim.now().getTime() - 86400000);
    return d.toISOString().slice(0, 10);
  }

  url(layer, lat, lng, date) {
    const hw = Math.min(40, HALF / Math.max(0.25, Math.cos((lat * Math.PI) / 180)));
    const minLat = Math.max(-90, lat - HALF), maxLat = Math.min(90, lat + HALF);
    const minLng = lng - hw, maxLng = lng + hw;
    const h = 1024, w = Math.round(Math.min(2048, (h * (maxLng - minLng)) / (maxLat - minLat)));
    return {
      url: `${WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=${layer.id}&SRS=EPSG:4326&BBOX=${minLng.toFixed(3)},${minLat.toFixed(3)},${maxLng.toFixed(3)},${maxLat.toFixed(3)}&WIDTH=${w}&HEIGHT=${h}&FORMAT=image/jpeg&TIME=${date}`,
      box: { minLat, maxLat, minLng, maxLng },
    };
  }

  /** Called every frame while riding with the satellite's ground point and heading. */
  update(info, ahead) {
    if (info && this.active) {
      // Centre each patch a little ahead of the satellite, where the camera is looking.
      const lat = info.lat + ahead.lat, lng = info.lng + ahead.lng;
      const far = !this.center || Math.hypot(lat - this.center.lat, (lng - this.center.lng) * Math.cos((lat * Math.PI) / 180)) > HALF * 0.45;
      if (far && !this.loading && Math.abs(lng) < 180 - HALF * 2) this.load(lat, lng, 0);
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

  load(lat, lng, layerIndex) {
    const layer = LAYERS[layerIndex];
    if (!layer) { this.loading = false; return; }
    this.loading = true;
    const date = this.date();
    const { url, box } = this.url(layer, lat, lng, date);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.loading = false;
      if (!this.active) return;
      this.center = { lat, lng };
      this.addPatch(img, box);
      this.current = { url, label: layer.label, date, lat, lng };
    };
    img.onerror = () => this.load(lat, lng, layerIndex + 1);
    img.src = url;
  }

  addPatch(img, box) {
    const g = this.globe;
    const N = 56;
    const pos = [], uv = [], idx = [];
    const v = new THREE.Vector3();
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const u = i / N, t = j / N;
        const lng = box.minLng + u * (box.maxLng - box.minLng);
        const lat = box.minLat + t * (box.maxLat - box.minLat);
        const wrapped = ((lng + 540) % 360) - 180;
        // Drape over the land blocks; sit just above the sea elsewhere.
        const r = g.terrain.waterAt(wrapped, lat) ? 1.0025 : g.topR(wrapped, lat) + 0.0018;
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
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    g.root.add(mesh);
    for (const p of this.patches) p.dying = true;
    this.patches.push({ mesh, fade: 0, dying: false });
  }

  start() { this.active = true; this.center = null; }

  stop() {
    this.active = false;
    this.current = null;
    for (const p of this.patches) p.dying = true;
  }
}
