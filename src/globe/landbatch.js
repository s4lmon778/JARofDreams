import * as THREE from 'three';
import { patchTop, patchSide } from './terrain.js';

/**
 * All land in ONE draw call per material (tops, walls, outlines) instead of three per
 * country piece. Each vertex carries its country index; a 256x3 float texture holds the
 * per-country state the vertex shader reads:
 *   row 0: dim, hidden (drawn by its own meshes instead), hover, lift
 *   row 1: colour multiplier (tints, marks)
 *   row 2: sideways offset (the exploded-view push)
 * Only a country whose own islands split apart, or that is selected, marked or pulsing,
 * is hidden here and drawn by its own meshes; everything else is a texel write.
 */
const W = 256, H = 3;

export const MERGED_STATE_GLSL = `
  vec4 jst = texture2D(uState, vec2((aC + 0.5) / 256.0, 0.5 / 3.0));
  vec4 jtn = texture2D(uState, vec2((aC + 0.5) / 256.0, 1.5 / 3.0));
  vec4 jof = texture2D(uState, vec2((aC + 0.5) / 256.0, 2.5 / 3.0));
  transformed += normalize(position) * jst.a + jof.xyz;
  if (jst.g > 0.5) transformed = vec3(0.0);
`;

export class LandBatch {
  constructor(globe, views) {
    this.data = new Float32Array(W * H * 4);
    for (let i = 0; i < W; i++) this.data[(W + i) * 4] = this.data[(W + i) * 4 + 1] = this.data[(W + i) * 4 + 2] = 1;
    this.tex = new THREE.DataTexture(this.data, W, H, THREE.RGBAFormat, THREE.FloatType);
    this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
    this.tex.needsUpdate = true;
    this.uState = { value: this.tex };

    const buf = () => ({ pos: [], nor: [], cen: [], cid: [] });
    const walls = buf(), tops = buf(), lpos = [], lcid = [];
    views.forEach((v, ci) => {
      for (const piece of v.lands) {
        const g = piece.mesh.geometry;
        const p = g.attributes.position.array, n = g.attributes.normal?.array, c = g.attributes.aCenter.array;
        for (const grp of g.groups) {
          const into = grp.materialIndex === 0 ? walls : tops;
          for (let k = grp.start; k < grp.start + grp.count; k++) {
            into.pos.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
            into.nor.push(n ? n[k * 3] : 0, n ? n[k * 3 + 1] : 0, n ? n[k * 3 + 2] : 0);
            into.cen.push(c[k * 3], c[k * 3 + 1], c[k * 3 + 2]);
            into.cid.push(ci);
          }
        }
        const lp = piece.line.geometry.attributes.position.array;
        for (let k = 0; k < lp.length; k++) lpos.push(lp[k]);
        for (let k = 0; k < lp.length / 3; k++) lcid.push(ci);
      }
    });
    const make = (b) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      geo.setAttribute('aCenter', new THREE.Float32BufferAttribute(b.cen, 3));
      geo.setAttribute('aC', new THREE.Float32BufferAttribute(b.cid, 1));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
      return geo;
    };
    const merged = { JAR_MERGED: '' };
    const top = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    const side = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    for (const m of [top, side]) { m.defines = merged; m.userData.uState = this.uState; }
    patchTop(top);
    patchSide(side);
    this.top = new THREE.Mesh(make(tops), top);
    this.walls = new THREE.Mesh(make(walls), side);
    // Shadows from the batch need the same per-country moves in the depth pass.
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (shader) => {
      shader.uniforms.uState = this.uState;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aC; uniform sampler2D uState;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + MERGED_STATE_GLSL);
    };
    depth.customProgramCacheKey = () => 'jar-merged-depth';
    for (const m of [this.top, this.walls]) {
      m.receiveShadow = true; m.castShadow = false; m.customDepthMaterial = depth;
      m.raycast = () => {}; m.frustumCulled = false; globe.root.add(m);
    }

    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lpos, 3));
    lg.setAttribute('aC', new THREE.Float32BufferAttribute(lcid, 1));
    const lm = new THREE.LineBasicMaterial({ color: 0x17212b, transparent: true, opacity: 1 });
    const uState = this.uState;
    lm.onBeforeCompile = (shader) => {
      shader.uniforms.uState = uState;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aC; uniform sampler2D uState; varying float vA;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${MERGED_STATE_GLSL}
          vA = 0.42 * (1.0 - 0.72 * jst.r);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vA;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vA;');
    };
    lm.customProgramCacheKey = () => 'jar-lines-merged';
    this.lines = new THREE.LineSegments(lg, lm);
    this.lines.raycast = () => {};
    this.lines.frustumCulled = false;
    globe.root.add(this.lines);
    this.dirty = false;
  }

  write(i, dim, hidden, hover, lift, color, off) {
    const d = this.data, o = i * 4, t = (W + i) * 4, f = (2 * W + i) * 4;
    const vals = [dim, hidden ? 1 : 0, hover, lift, color.r, color.g, color.b, off.x, off.y, off.z];
    const at = [o, o + 1, o + 2, o + 3, t, t + 1, t + 2, f, f + 1, f + 2];
    for (let k = 0; k < 10; k++) {
      if (d[at[k]] !== vals[k]) { d[at[k]] = vals[k]; this.dirty = true; }
    }
  }

  flush() {
    if (!this.dirty) return;
    this.tex.needsUpdate = true;
    this.dirty = false;
  }

  setClipping(planes) {
    for (const m of [this.top.material, this.walls.material, this.lines.material]) {
      m.clippingPlanes = planes;
      m.clipIntersection = true;
      m.needsUpdate = true;
    }
  }
}
