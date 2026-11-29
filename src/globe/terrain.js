import * as THREE from 'three';
import { geoEquirectangular, geoPath } from 'd3-geo';

// Real Earth surface, from NASA imagery (public domain, via three-globe's example set):
//   earth-color.jpg   Blue Marble with shaded relief and ocean-floor bathymetry
//   earth-terrain.png R = land elevation (0..~8.8 km), G = water mask (255 = water)
//   earth-night.jpg   city lights at night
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
  const [colorImg, terrainImg, nightImg] = await Promise.all([
    loadImage(base + 'textures/earth-color.jpg'),
    loadImage(base + 'textures/earth-terrain.png'),
    loadImage(base + 'textures/earth-night.jpg').catch(() => null),
  ]);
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
  return { elevKm };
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
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  for (const f of features) {
    ctx.beginPath();
    path(f);
    ctx.fill();
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  terrainUniforms.uCover.value = t;
  return t;
}

// ------------------------------------------------------------------ shaders
const COMMON = /* glsl */ `
  uniform sampler2D uColor; uniform sampler2D uTerrain; uniform sampler2D uNightTex;
  uniform float uTime; uniform float uBump; uniform float uExag; uniform float uTop; uniform float uDim;
  uniform vec3 uSun; uniform float uNightOn; uniform sampler2D uCover;

  float jhash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float jnoise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(jhash(i), jhash(i + vec3(1, 0, 0)), f.x), mix(jhash(i + vec3(0, 1, 0)), jhash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(jhash(i + vec3(0, 0, 1)), jhash(i + vec3(1, 0, 1)), f.x), mix(jhash(i + vec3(0, 1, 1)), jhash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  // Molten bed under the land: cooled basalt crust split by glowing lava veins that slowly drift.
  // Returns vec4(crust colour, glow 0..1).
  vec4 jarMagma(vec3 p, float t) {
    vec3 q = normalize(p) * 52.0;
    float n1 = jnoise(q + vec3(0.0, t * 0.04, 0.0));
    float n2 = jnoise(q * 2.3 - vec3(t * 0.06, 0.0, t * 0.03));
    float ridge = 1.0 - abs((n1 * 0.68 + n2 * 0.32) * 2.0 - 1.0);
    float vein = pow(ridge, 11.0);
    float pulse = 0.82 + 0.18 * sin(t * 1.4 + n1 * 9.0);
    vec3 crust = mix(vec3(0.07, 0.05, 0.045), vec3(0.28, 0.07, 0.02), pow(ridge, 4.0));
    return vec4(crust, clamp(vein * pulse * 1.4, 0.0, 1.0));
  }
  varying vec3 vObj; varying vec3 vEastV; varying vec3 vNorthV;

  vec2 jarUV(vec3 p) {
    vec3 d = normalize(p);
    float lat = asin(clamp(d.y, -1.0, 1.0));
    float u1 = atan(d.x, d.z) / 6.28318530718 + 0.5;
    float u2 = fract(u1 + 0.5) - 0.5;
    // pick the parameterisation without the seam so mipmaps don't streak at 180 degrees
    float u = fwidth(u1) <= fwidth(u2) + 1e-6 ? u1 : u2;
    return vec2(u, lat / 3.14159265359 + 0.5);
  }
  float jarLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

  // The simple palette: imagery decides which biome, the palette decides the colour.
  vec3 jarBiome(vec3 c, float el) {
    float l = jarLuma(c);
    float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    float veg = smoothstep(-0.07, 0.03, c.g - c.r);
    float dense = veg * smoothstep(0.30, 0.17, l);
    float dryDark = (1.0 - veg) * smoothstep(0.36, 0.2, l);
    vec3 col = mix(vec3(0.95, 0.80, 0.53), vec3(0.80, 0.77, 0.44), smoothstep(-0.16, -0.07, c.g - c.r)); // desert -> savanna
    col = mix(col, vec3(0.45, 0.74, 0.34), veg);            // grassland
    col = mix(col, vec3(0.17, 0.52, 0.27), dense);          // forest
    col = mix(col, vec3(0.62, 0.55, 0.47), dryDark * 0.85); // bare rock
    col = mix(col, vec3(0.60, 0.56, 0.52), smoothstep(0.36, 0.5, el) * 0.7); // high mountains
    float snow = max(smoothstep(0.68, 0.8, l) * smoothstep(0.2, 0.08, sat), smoothstep(0.66, 0.78, el));
    return mix(col, vec3(0.96, 0.97, 1.0), snow);
  }
  vec3 jarSea(float depthLuma) {
    vec3 sea = mix(vec3(0.05, 0.28, 0.66), vec3(0.12, 0.50, 0.90), smoothstep(0.11, 0.14, depthLuma));
    return mix(sea, vec3(0.30, 0.76, 0.93), smoothstep(0.26, 0.30, depthLuma));
  }
  float jarNight(vec3 p) { return uNightOn * smoothstep(0.06, -0.16, dot(normalize(p), uSun)); }
  vec3 jarShadeNight(vec3 c, float n, vec3 p) {
    float dusk = uNightOn * (1.0 - smoothstep(0.0, 0.14, abs(dot(normalize(p), uSun) + 0.02)));
    c = mix(c, c * vec3(1.0, 0.72, 0.55), dusk * 0.5);
    return mix(c, c * vec3(0.07, 0.09, 0.2), n);
  }
`;

const VERT_HEAD = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vEastV;
  varying vec3 vNorthV;
`;
const VERT_BODY = /* glsl */ `
  vObj = position;
  vec3 jn = normalize(position);
  vec3 je = normalize(cross(vec3(0.0, 1.0, 0.0), jn) + vec3(1e-5, 0.0, 0.0));
  vec3 jN = cross(jn, je);
  vEastV = normalize(normalMatrix * je);
  vNorthV = normalize(normalMatrix * jN);
`;

const BUMP = /* glsl */ `
  {
    vec2 jt = vec2(1.0 / 2048.0, 1.0 / 1024.0);
    float eE = texture2D(uTerrain, juv + vec2(jt.x, 0.0)).r - texture2D(uTerrain, juv - vec2(jt.x, 0.0)).r;
    float eN = texture2D(uTerrain, juv + vec2(0.0, jt.y)).r - texture2D(uTerrain, juv - vec2(0.0, jt.y)).r;
    normal = normalize(normal - (eE * vEastV + eN * vNorthV) * uBump);
  }`;

const LIGHTS = /* glsl */ `#include <emissivemap_fragment>
  {
    float city = texture2D(uNightTex, juv).r;
    totalEmissiveRadiance += vec3(1.0, 0.74, 0.38) * pow(city, 1.4) * jnight * 2.6 * (1.0 - uDim * 0.8);
  }`;

function patch(material, key, edit) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);
    // Per-material: how far this country is faded back (0 in focus, 1 ghosted).
    shader.uniforms.uDim = material.userData.uDim || { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + COMMON);
    edit(shader);
  };
  material.customProgramCacheKey = () => key;
}

/** Land tops: biome palette from the imagery, relief-lit from elevation, dark with city lights at night. */
export function patchTop(material) {
  patch(material, 'jar-top-3', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 juv = jarUV(vObj);
        float jel = texture2D(uTerrain, juv).r;
        vec3 jtex = jarBiome(texture2D(uColor, juv).rgb, jel);
        jtex = mix(jtex, vec3(jarLuma(jtex)) * 0.75 + 0.2, uDim * 0.85);
        float jnight = jarNight(vObj);
        diffuseColor.rgb *= jarShadeNight(jtex, jnight, vObj);`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BUMP)
      .replace('#include <emissivemap_fragment>', LIGHTS);
  });
}

/** Cut walls: a turf edge, then soil, then banded rock, measured down from the real surface height. */
export function patchSide(material) {
  patch(material, 'jar-side-3', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 juv = jarUV(vObj);
      float jel = texture2D(uTerrain, juv).r;
      float jtop = uTop + jel * uExag;
      float jd = jtop - length(vObj);
      float band = step(0.5, fract(length(vObj) * 300.0));
      vec3 turf = mix(vec3(0.36, 0.66, 0.30), vec3(0.95, 0.96, 0.98), smoothstep(0.66, 0.78, jel));
      vec3 soil = mix(vec3(0.56, 0.38, 0.22), vec3(0.49, 0.32, 0.19), band);
      vec3 rock = mix(vec3(0.55, 0.51, 0.47), vec3(0.47, 0.43, 0.40), band);
      vec3 deep = vec3(0.36, 0.32, 0.30);
      vec3 strata = jd < 0.0035 ? turf : jd < 0.016 ? soil : jd < 0.04 ? rock : deep;
      strata = mix(strata, vec3(jarLuma(strata)) * 0.8 + 0.18, uDim * 0.8);
      diffuseColor.rgb *= jarShadeNight(strata, jarNight(vObj) * 0.8, vObj);
      float jheat = smoothstep(0.042, 0.06, jd) * (1.0 - uDim * 0.7);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.0, 0.33, 0.05) * jheat * (0.55 + 0.25 * sin(uTime * 1.3 + length(vObj) * 400.0));`);
  });
}

/** Sea: three depth bands read from the bathymetry, islands in the land palette, swell and night. */
export function patchOcean(material) {
  patch(material, 'jar-ocean-3', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 juv = jarUV(vObj);
        vec3 jraw = texture2D(uColor, juv).rgb;
        vec4 jter = texture2D(uTerrain, juv);
        float jwater = smoothstep(0.35, 0.65, jter.g);
        vec3 sea = jarSea(dot(jraw, vec3(0.2, 0.3, 0.5)));
        vec3 isle = jarBiome(jraw, jter.r);
        float jnight = jarNight(vObj);
        float jcover = texture2D(uCover, juv).r;
        vec4 jmag = jarMagma(vObj, uTime);
        jwater *= 1.0 - jcover;
        vec3 surface = jarShadeNight(mix(isle, sea, jwater), jnight, vObj);
        diffuseColor.rgb *= mix(surface, jmag.rgb, jcover);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(mix(0.85, 0.42, jwater), 1.0, jnight), 0.95, jcover);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Two crossing swells at unrelated scales, so no grid pattern shows up close.
          vec3 q = vObj * 70.0;
          float t = uTime;
          vec2 w = vec2(
            sin(q.x * 1.73 + q.z * 0.61 + t * 0.9) + 0.6 * sin(q.y * 3.71 - q.x * 1.3 - t * 0.7),
            sin(q.z * 1.91 - q.x * 0.43 - t * 0.8) + 0.6 * sin(q.y * 2.83 + q.z * 2.2 + t * 1.1));
          normal = normalize(normal + (w.x * vEastV + w.y * vNorthV) * 0.012 * jwater * (1.0 - jnight));
        }`)
      .replace('#include <emissivemap_fragment>', LIGHTS.replace('(1.0 - uDim * 0.8)', '(1.0 - jwater) * (1.0 - jcover)') + `
        totalEmissiveRadiance += vec3(1.0, 0.3, 0.04) * jmag.a * 1.6 * jcover + vec3(0.35, 0.06, 0.01) * jcover * 0.25;`);
  });
}
