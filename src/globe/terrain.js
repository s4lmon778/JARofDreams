import * as THREE from 'three';
import { geoEquirectangular, geoPath } from 'd3-geo';
import { MERGED_STATE_GLSL } from './landbatch.js';

// Real Earth surface, from NASA imagery (public domain, via three-globe's example set):
//   earth-color.jpg   Blue Marble with shaded relief and ocean-floor bathymetry
//   earth-terrain.png R = land elevation (0..~8.8 km), G = water mask (255 = water)
//   earth-night.jpg   city lights at night
//   earth-geo.png     R = sea depth (Natural Earth bathymetry, 0..11 km), G = glow along the
//                     real tectonic plate boundaries (Bird 2002, PB2002), B = plate id x4
// The imagery is read as data, not shown as-is: each texel is sorted into a small
// palette of flat biome colours (forest, grass, savanna, desert, rock, snow) and the
// sea into three depth bands. Relief comes from lighting the real elevation, and
// the real sun position splits day from night, where city lights come on.

export const ELEV_MAX_KM = 8.85;
export const EXAG = 0.0021; // globe units per km of elevation (~11x true scale)

export const terrainUniforms = {
  uColor: { value: null },
  uTerrain: { value: null },
  uNightTex: { value: null },
  uTime: { value: 0 },
  uBump: { value: 5.5 },
  uExag: { value: EXAG * ELEV_MAX_KM },
  uTop: { value: 1.024 },
  uSun: { value: new THREE.Vector3(0, 0, 1) },
  uNightOn: { value: 1 },
  uCover: { value: null },
  uGeo: { value: null },
  uSeaExag: { value: 0.017 }, // how far the deepest trench (11 km) sinks below sea level
};

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load ' + url));
    img.src = url;
  });
}

function texture(img, srgb) {
  const t = new THREE.Texture(img);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Loads the textures and returns a CPU elevation sampler for the geometry. */
export async function loadTerrain(base = import.meta.env.BASE_URL) {
  const [colorImg, terrainImg, nightImg, geoImg] = await Promise.all([
    loadImage(base + 'textures/earth-color.jpg'),
    loadImage(base + 'textures/earth-terrain.png'),
    loadImage(base + 'textures/earth-night.jpg').catch(() => null),
    loadImage(base + 'textures/earth-geo.png').catch(() => null),
  ]);
  if (geoImg) terrainUniforms.uGeo.value = texture(geoImg, false);
  else {
    terrainUniforms.uGeo.value = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    terrainUniforms.uGeo.value.needsUpdate = true;
  }
  terrainUniforms.uColor.value = texture(colorImg, true);
  terrainUniforms.uTerrain.value = texture(terrainImg, false);
  terrainUniforms.uNightTex.value = nightImg ? texture(nightImg, false) : new THREE.DataTexture(new Uint8Array(4), 1, 1);
  if (!nightImg) terrainUniforms.uNightTex.value.needsUpdate = true;

  const w = terrainImg.width, h = terrainImg.height;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(terrainImg, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data;
  const sample = (x, y) => px[(y * w + x) * 4];

  /** Elevation in km at a lng/lat, bilinear; 0 over water. */
  const elevKm = (lng, lat) => {
    const fx = (((lng + 180) / 360) * w + w) % w;
    const fy = Math.min(h - 1.001, Math.max(0, ((90 - lat) / 180) * h));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = (x0 + 1) % w, y1 = y0 + 1;
    const tx = fx - x0, ty = fy - y0;
    const v = (sample(x0, y0) * (1 - tx) + sample(x1, y0) * tx) * (1 - ty) + (sample(x0, y1) * (1 - tx) + sample(x1, y1) * tx) * ty;
    return (v / 255) * ELEV_MAX_KM;
  };
  /** True over sea (the water mask), nearest texel. */
  const waterAt = (lng, lat) => {
    const x = Math.floor((((lng + 180) / 360) * w + w) % w);
    const y = Math.min(h - 1, Math.max(0, Math.floor(((90 - lat) / 180) * h)));
    return px[(y * w + x) * 4 + 1] > 127;
  };
  return { elevKm, waterAt };
}

/**
 * A mask of where the map's countries sit (white = under a land block). The sea shader
 * uses it to put magma, not imagery, in the gaps that open when blocks lift apart.
 */
export function buildCoverMask(features) {
  const w = 2048, h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const proj = geoEquirectangular().scale(w / (2 * Math.PI)).translate([w / 2, h / 2]).precision(0.2);
  const path = geoPath(proj, ctx);
  ctx.fillStyle = '#fff';
  for (const f of features) {
    ctx.beginPath();
    path(f);
    ctx.fill();
  }
  // Erode the coastline by a few texels (a min filter: darkest of shifted copies), so the
  // coarse world outline never puts lava in the sea beside a detailed state or county coast.
  // Borders between countries stay white, so the gaps between lifted blocks still glow.
  const copy = document.createElement('canvas');
  copy.width = w; copy.height = h;
  copy.getContext('2d').drawImage(canvas, 0, 0);
  ctx.globalCompositeOperation = 'darken';
  for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, 2], [-2, 2], [2, -2]]) ctx.drawImage(copy, dx, dy);
  ctx.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  terrainUniforms.uCover.value = t;
  return t;
}

/**
 * Low-poly without `flat` varyings (which ANGLE's Direct3D backend - Chrome on Windows -
 * can drop for large draws): un-index the geometry and give every vertex its triangle's
 * centre. The vertex shader samples the biome at that centre, so all three corners agree
 * and the face fills with one colour on every GPU.
 */
export function faceted(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position.array;
  const c = new Float32Array(p.length);
  for (let i = 0; i + 8 < p.length; i += 9) {
    const x = (p[i] + p[i + 3] + p[i + 6]) / 3, y = (p[i + 1] + p[i + 4] + p[i + 7]) / 3, z = (p[i + 2] + p[i + 5] + p[i + 8]) / 3;
    for (let k = 0; k < 9; k += 3) { c[i + k] = x; c[i + k + 1] = y; c[i + k + 2] = z; }
  }
  g.setAttribute('aCenter', new THREE.BufferAttribute(c, 3));
  return g;
}

// ------------------------------------------------------------------ shaders
// Low-poly style: every triangle takes ONE colour. The vertex shader reads the imagery
// at the vertex, picks a biome (or sea depth band) and hands it to the fragment shader
// as a `flat` varying, so the whole face is filled with it. Flat shading lights each
// facet on its own, and the real elevation in the geometry gives the mountains.

const SHARED = /* glsl */ `
  uniform sampler2D uColor; uniform sampler2D uTerrain; uniform sampler2D uNightTex; uniform sampler2D uCover;
  uniform sampler2D uGeo; uniform float uSeaExag;
  uniform float uTime; uniform float uBump; uniform float uExag; uniform float uTop;
  #ifdef JAR_MERGED
    // Batched land: per-country state arrives from the vertex shader instead of uniforms.
    varying float vMDim; varying vec3 vMTint;
    #define uDim vMDim
  #else
    uniform float uDim;
  #endif
  uniform vec3 uSun; uniform float uNightOn;

  float jhash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float jarLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
  vec2 jarUVv(vec3 p) {
    vec3 d = normalize(p);
    return vec2(atan(d.x, d.z) / 6.28318530718 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
  }
  // The simple palette: imagery decides which biome, the palette decides the colour.
  vec3 jarBiome(vec3 c, float el) {
    float l = jarLuma(c);
    float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    float veg = smoothstep(-0.07, 0.03, c.g - c.r);
    float dense = veg * smoothstep(0.30, 0.17, l);
    float dryDark = (1.0 - veg) * smoothstep(0.36, 0.2, l);
    vec3 col = mix(vec3(0.96, 0.80, 0.50), vec3(0.78, 0.80, 0.38), smoothstep(-0.16, -0.07, c.g - c.r)); // desert -> savanna
    col = mix(col, vec3(0.55, 0.85, 0.27), veg);            // grassland (bright lime)
    col = mix(col, vec3(0.25, 0.66, 0.24), dense);          // forest
    col = mix(col, vec3(0.66, 0.56, 0.45), dryDark * 0.85); // bare rock
    col = mix(col, vec3(0.62, 0.55, 0.50), smoothstep(0.36, 0.5, el) * 0.7); // high mountains
    float snow = max(smoothstep(0.68, 0.8, l) * smoothstep(0.2, 0.08, sat), smoothstep(0.66, 0.78, el));
    // Keep each region's own colour: the palette sets the family (forest, desert...), the real
    // imagery shifts it - red outback vs pale Sahara, dark Amazon vs olive taiga, tundra browns.
    vec3 real = clamp(mix(vec3(l), c, 1.7) * 1.25 + 0.04, 0.0, 1.0);
    col = mix(col, real, 0.42);
    // Lowland to highland: plains a touch richer, uplands drier and browner.
    col = mix(col, col * vec3(1.02, 0.94, 0.86), smoothstep(0.1, 0.32, el) * 0.6);
    return mix(col, vec3(0.96, 0.97, 1.0), snow);
  }
  // Sea colour from the real depth in km: shelf, slope, ridge crests and abyssal plains, trenches.
  vec3 jarSeaDepth(float d) {
    vec3 c = vec3(0.42, 0.85, 0.94);
    c = mix(c, vec3(0.24, 0.69, 0.93), smoothstep(0.12, 0.3, d));
    c = mix(c, vec3(0.13, 0.52, 0.88), smoothstep(0.8, 1.4, d));
    c = mix(c, vec3(0.09, 0.40, 0.80), smoothstep(2.4, 3.2, d));
    c = mix(c, vec3(0.06, 0.30, 0.68), smoothstep(4.3, 5.1, d));
    return mix(c, vec3(0.04, 0.17, 0.48), smoothstep(6.0, 7.2, d));
  }
  vec3 jarSea(float depthLuma) {
    vec3 sea = mix(vec3(0.07, 0.32, 0.78), vec3(0.13, 0.52, 0.95), smoothstep(0.11, 0.14, depthLuma));
    return mix(sea, vec3(0.26, 0.74, 0.97), smoothstep(0.26, 0.30, depthLuma));
  }
`;

const VERT_HEAD = /* glsl */ `
  ${SHARED}
  #ifdef JAR_MERGED
    attribute float aC; uniform sampler2D uState;
  #endif
  varying vec3 vObj;
  varying vec3 vFace;
  varying float vFaceW;
  attribute vec3 aCenter;
`;

const FRAG_HEAD = /* glsl */ `
  ${SHARED}
  varying vec3 vObj;
  varying vec3 vFace;
  varying float vFaceW;

  float jnoise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(jhash(i), jhash(i + vec3(1, 0, 0)), f.x), mix(jhash(i + vec3(0, 1, 0)), jhash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(jhash(i + vec3(0, 0, 1)), jhash(i + vec3(1, 0, 1)), f.x), mix(jhash(i + vec3(0, 1, 1)), jhash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  // Molten bed under the land. The big glowing rifts are the REAL tectonic plate boundaries
  // (where they cross this spot); each plate's crust has its own tone, and only faint cooling
  // cracks run through the middle of a plate.
  vec4 jarMagma(vec3 p, float t) {
    vec3 q = normalize(p) * 52.0;
    vec4 geo = texture2D(uGeo, jarUVv(p));
    float edge = geo.g;                                    // 1 on a plate boundary, fading over ~150 km
    float plate = jhash(vec3(floor(geo.b * 63.75 + 0.5)));  // a stable random per plate
    vec3 crust0 = mix(vec3(0.06, 0.045, 0.04), vec3(0.13, 0.075, 0.05), plate);
  #ifdef JAR_LITE
    float hot = smoothstep(0.25, 0.85, edge);
    return vec4(mix(crust0, vec3(0.36, 0.08, 0.02), hot), clamp(hot * 1.3, 0.0, 1.0));
  #endif
    float n1 = jnoise(q + vec3(0.0, t * 0.04, 0.0));
    float n2 = jnoise(q * 2.3 - vec3(t * 0.06, 0.0, t * 0.03));
    float ridge = 1.0 - abs((n1 * 0.68 + n2 * 0.32) * 2.0 - 1.0);
    float crack = pow(ridge, 16.0) * 0.18;
    float rift = smoothstep(0.18, 0.7, edge + (n1 - 0.5) * 0.14);
    float core = smoothstep(0.72, 0.96, edge + (n2 - 0.5) * 0.1);
    float pulse = 0.82 + 0.18 * sin(t * 1.4 + n1 * 9.0);
    vec3 crust = mix(crust0, vec3(0.28, 0.07, 0.02), max(pow(ridge, 5.0) * 0.22, rift));
    return vec4(crust, clamp((crack + rift * 0.55 + core * 0.9) * pulse * 1.3, 0.0, 1.0));
  }
  vec2 jarUV(vec3 p) {
    vec3 d = normalize(p);
    float lat = asin(clamp(d.y, -1.0, 1.0));
    float u1 = atan(d.x, d.z) / 6.28318530718 + 0.5;
    float u2 = fract(u1 + 0.5) - 0.5;
    float u = fwidth(u1) <= fwidth(u2) + 1e-6 ? u1 : u2;
    return vec2(u, lat / 3.14159265359 + 0.5);
  }
  float jarNight(vec3 p) { return uNightOn * smoothstep(0.06, -0.16, dot(normalize(p), uSun)); }
  vec3 jarShadeNight(vec3 c, float n, vec3 p) {
  #ifndef JAR_LITE
    float dusk = uNightOn * (1.0 - smoothstep(0.0, 0.14, abs(dot(normalize(p), uSun) + 0.02)));
    c = mix(c, c * vec3(1.0, 0.72, 0.55), dusk * 0.5);
  #endif
    return mix(c, c * vec3(0.07, 0.09, 0.2), n);
  }
`;

const LIGHTS = /* glsl */ `#include <emissivemap_fragment>
  #ifndef JAR_LITE
  {
    float city = texture2D(uNightTex, juv).r;
    totalEmissiveRadiance += vec3(1.0, 0.74, 0.38) * pow(city, 1.4) * jnight * 2.6 * (1.0 - uDim * 0.8);
  }
  #endif`;

// Every terrain material, so the quality setting can switch them all to the lite path at once.
const PATCHED = new Set();
let lite = false;
export function unpatch(m) { PATCHED.delete(m); }
export function setLite(on) {
  lite = on;
  for (const m of PATCHED) applyLite(m);
}
function applyLite(m) {
  const d = { ...(m.defines || {}) };
  if (lite) d.JAR_LITE = ''; else delete d.JAR_LITE;
  m.defines = d;
  m.needsUpdate = true;
}

function patch(material, key, vertBody, edit) {
  material.flatShading = true;
  PATCHED.add(material);
  if (lite) applyLite(material);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);
    // Per-material: how far this country is faded back (0 in focus, 1 ghosted).
    shader.uniforms.uDim = material.userData.uDim || { value: 0 };
    if (material.userData.uState) shader.uniforms.uState = material.userData.uState;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vObj = position;\n' + MERGED_VERT + vertBody);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD);
    edit(shader);
  };
  material.customProgramCacheKey = () => key + (material.defines && 'JAR_MERGED' in material.defines ? '-m' : '');
}

// Batched land: read this vertex's country state (dim, hidden, hover, lift, colour) from the data texture.
const MERGED_VERT = /* glsl */ `
  #ifdef JAR_MERGED
    ${MERGED_STATE_GLSL}
    vMDim = jst.r;
    vMTint = jtn.rgb * (1.0 - 0.07 * jst.b);
  #endif
`;

// One shade wobble per facet, so flat plains still read as low-poly triangles.
const FACET = /* glsl */ `float jshade = 0.9 + 0.12 * jhash(floor(aCenter * 900.0));`;

/** Land tops: one biome colour per triangle, lit per facet, dark with city lights at night. */
export function patchTop(material) {
  patch(material, 'jar-top-lp2', `
    vec2 jv = jarUVv(aCenter);
    ${FACET}
    vFace = jarBiome(texture2D(uColor, jv).rgb, texture2D(uTerrain, jv).r) * jshade;
    vFaceW = 0.0;`,
  (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifdef JAR_MERGED
          diffuseColor.rgb *= vMTint;
        #endif
        vec2 juv = jarUV(vObj);
        vec3 jtex = mix(vFace, vec3(jarLuma(vFace)) * 0.75 + 0.2, uDim * 0.85);
        float jnight = jarNight(vObj);
        diffuseColor.rgb *= jarShadeNight(jtex, jnight, vObj);`)
      .replace('#include <emissivemap_fragment>', LIGHTS);
  });
}

/** Cut walls: a turf edge, then earthy bands, glowing hot toward the base. */
export function patchSide(material) {
  patch(material, 'jar-side-lp', `
    vFace = vec3(0.0);
    vFaceW = texture2D(uTerrain, jarUVv(position)).r;`,
  (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      #ifdef JAR_MERGED
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.77, 0.79, 0.78), vMDim);
      #endif
      vec2 juv = jarUV(vObj);
      float jel = texture2D(uTerrain, juv).r;
      float jtop = uTop + jel * uExag;
      float jd = jtop - length(vObj);
      float band = step(0.5, fract(length(vObj) * 220.0));
      vec3 turf = mix(vec3(0.42, 0.76, 0.28), vec3(0.95, 0.96, 0.98), smoothstep(0.66, 0.78, jel));
      vec3 soil = mix(vec3(0.70, 0.42, 0.24), vec3(0.62, 0.36, 0.20), band);
      vec3 rock = mix(vec3(0.58, 0.44, 0.34), vec3(0.50, 0.38, 0.30), band);
      vec3 deep = vec3(0.38, 0.28, 0.24);
      vec3 strata = jd < 0.004 ? turf : jd < 0.018 ? soil : jd < 0.04 ? rock : deep;
      strata = mix(strata, vec3(jarLuma(strata)) * 0.8 + 0.18, uDim * 0.8);
      diffuseColor.rgb *= jarShadeNight(strata, jarNight(vObj) * 0.8, vObj);
      float jheat = smoothstep(0.042, 0.06, jd) * (1.0 - uDim * 0.7);
      // Where a real plate boundary runs through the block, its side shows a glowing fault.
      float jfault = smoothstep(0.75, 0.97, texture2D(uGeo, juv).g) * smoothstep(0.003, 0.012, jd) * (1.0 - uDim * 0.8);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.05, 0.02), jfault * 0.7);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.0, 0.33, 0.05) * (jheat * (0.55 + 0.25 * sin(uTime * 1.3 + length(vObj) * 400.0)) + jfault * 0.9);`);
  });
}

/**
 * Sea: the real sea floor. Each vertex sinks by the measured depth (shelves, ridges, trenches,
 * exaggerated like the land) and each facet takes the colour of its depth band. Magma under the land.
 */
export function patchOcean(material) {
  patch(material, 'jar-ocean-lp3', `
    vec2 jv = jarUVv(aCenter);
    vec4 jter = texture2D(uTerrain, jv);
    ${FACET}
    // Depth at this corner (shared by every face that meets here, so the surface stays closed).
    float jdv = texture2D(uGeo, jarUVv(position)).r;
    transformed *= 1.0 - jdv * uSeaExag;
    // Sea facets are always sea: the land is drawn by the blocks, and a facet touching the
    // coast becomes shallow-shelf turquoise instead of a stray wedge of land colour.
    float w = smoothstep(0.35, 0.65, jter.g);
    float dkm = texture2D(uGeo, jv).r * 11.0 * w;
    vFace = jarSeaDepth(dkm) * (0.94 + 0.06 * jshade);
    vFaceW = 1.0;`,
  (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 juv = jarUV(vObj);
        // Under the land the sea surface is cut away: when a block lifts, you look down
        // into its pit (walls and a lava floor, drawn separately) instead of a flat skin.
        if (texture2D(uCover, juv).r > 0.5) discard;
        float jnight = jarNight(vObj);
        float jcover = 0.0;
        float jwater = vFaceW;
        diffuseColor.rgb *= jarShadeNight(vFace, jnight, vObj);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(mix(0.85, 0.5, jwater), 1.0, jnight), 0.95, jcover);`)
      .replace('#include <emissivemap_fragment>', LIGHTS.replace('(1.0 - uDim * 0.8)', '(1.0 - jwater)'));
  });
}

/** The floor of a pit left by a lifted block: cooled crust split by glowing, drifting lava. */
export function patchMagma(material) {
  patch(material, 'jar-magma', `
    vFace = vec3(0.0);
    vFaceW = 0.0;`,
  (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 jmag = jarMagma(vObj, uTime);
        diffuseColor.rgb *= jmag.rgb;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.0, 0.3, 0.04) * jmag.a * 1.8 + vec3(0.4, 0.07, 0.01) * 0.35;`);
  });
}
