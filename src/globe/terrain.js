import * as THREE from 'three';

// Real Earth surface, from NASA imagery (public domain, via three-globe's example set):
//   earth-color.jpg   Blue Marble with shaded relief and ocean-floor bathymetry
//   earth-terrain.png R = land elevation (0..~8.8 km), G = water mask (255 = water)
// The land blocks are raised by elevation, their tops wear the imagery with mountain
// shading, their cut walls show strata, and the sea is coloured by real depth.

export const ELEV_MAX_KM = 8.85;
export const EXAG = 0.0021; // globe units per km of elevation (~11x true scale)

export const terrainUniforms = {
  uColor: { value: null },
  uTerrain: { value: null },
  uTime: { value: 0 },
  uBump: { value: 5.5 },
  uExag: { value: EXAG * ELEV_MAX_KM },
  uTop: { value: 1.024 },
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

/** Loads the textures and returns a CPU elevation sampler for the geometry. */
export async function loadTerrain(base = import.meta.env.BASE_URL) {
  const [colorImg, terrainImg] = await Promise.all([
    loadImage(base + 'textures/earth-color.jpg'),
    loadImage(base + 'textures/earth-terrain.png'),
  ]);
  const color = new THREE.Texture(colorImg);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = THREE.RepeatWrapping;
  color.anisotropy = 8;
  color.needsUpdate = true;
  const terrain = new THREE.Texture(terrainImg);
  terrain.wrapS = THREE.RepeatWrapping;
  terrain.needsUpdate = true;
  terrainUniforms.uColor.value = color;
  terrainUniforms.uTerrain.value = terrain;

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

// ------------------------------------------------------------------ shaders
const UV = /* glsl */ `
  vec2 jarUV(vec3 p) {
    vec3 d = normalize(p);
    float lat = asin(clamp(d.y, -1.0, 1.0));
    float u1 = atan(d.x, d.z) / 6.28318530718 + 0.5;
    float u2 = fract(u1 + 0.5) - 0.5;
    // pick the parameterisation without the seam so mipmaps don't streak at 180 degrees
    float u = fwidth(u1) <= fwidth(u2) + 1e-6 ? u1 : u2;
    return vec2(u, lat / 3.14159265359 + 0.5);
  }
  vec3 jarSat(vec3 c, float s) { float l = dot(c, vec3(0.299, 0.587, 0.114)); return mix(vec3(l), c, s); }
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

function patch(material, key, edit) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);
    // Per-material: how far this country is faded back (0 in focus, 1 ghosted).
    shader.uniforms.uDim = material.userData.uDim || { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
       uniform sampler2D uColor; uniform sampler2D uTerrain; uniform float uTime; uniform float uBump; uniform float uExag; uniform float uTop; uniform float uDim;
       ${VERT_HEAD}
       ${UV}`,
    );
    edit(shader);
  };
  material.customProgramCacheKey = () => key;
}

/** Land tops: Blue Marble colour x the material tint, relief-shaded from elevation, snow on high peaks. */
export function patchTop(material) {
  patch(material, 'jar-top', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 juv = jarUV(vObj);
        vec3 jtex = texture2D(uColor, juv).rgb;
        jtex = jarSat(jtex, 1.4) * 1.18;
        float jel = texture2D(uTerrain, juv).r;
        jtex = mix(jtex, vec3(0.96, 0.97, 1.0), smoothstep(0.5, 0.68, jel) * 0.75);
        jtex = mix(jtex, vec3(dot(jtex, vec3(0.299, 0.587, 0.114))) * 0.75 + 0.2, uDim * 0.85);
        diffuseColor.rgb *= jtex;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 jt = vec2(1.0 / 2048.0, 1.0 / 1024.0);
          float eE = texture2D(uTerrain, juv + vec2(jt.x, 0.0)).r - texture2D(uTerrain, juv - vec2(jt.x, 0.0)).r;
          float eN = texture2D(uTerrain, juv + vec2(0.0, jt.y)).r - texture2D(uTerrain, juv - vec2(0.0, jt.y)).r;
          normal = normalize(normal - (eE * vEastV + eN * vNorthV) * uBump);
        }`);
  });
}

/** Cut walls: a turf edge, then soil, then banded rock, measured down from the real surface height. */
export function patchSide(material) {
  patch(material, 'jar-side', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 juv = jarUV(vObj);
      float jel = texture2D(uTerrain, juv).r;
      float jtop = uTop + jel * uExag;
      float jd = jtop - length(vObj);
      float band = sin(length(vObj) * 1900.0) * 0.5 + 0.5;
      vec3 turf = mix(vec3(0.30, 0.62, 0.22), vec3(0.93, 0.94, 0.97), smoothstep(0.5, 0.68, jel));
      vec3 soil = mix(vec3(0.50, 0.33, 0.19), vec3(0.42, 0.27, 0.16), band);
      vec3 rock = mix(vec3(0.46, 0.43, 0.40), vec3(0.36, 0.33, 0.31), band);
      vec3 deep = vec3(0.28, 0.25, 0.24);
      vec3 strata = jd < 0.0035 ? turf : jd < 0.016 ? soil : jd < 0.04 ? rock : deep;
      strata = mix(strata, vec3(dot(strata, vec3(0.299, 0.587, 0.114))) * 0.8 + 0.18, uDim * 0.8);
      diffuseColor.rgb *= strata;`);
  });
}

/** Sea: depth read from the Blue Marble bathymetry, mapped to a bright ramp, with moving glints. */
export function patchOcean(material) {
  patch(material, 'jar-ocean', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 juv = jarUV(vObj);
        vec3 jtex = texture2D(uColor, juv).rgb;
        float jwater = texture2D(uTerrain, juv).g;
        float jl = dot(jtex, vec3(0.2, 0.3, 0.5));
        vec3 sea = mix(vec3(0.02, 0.17, 0.48), vec3(0.08, 0.45, 0.90), smoothstep(0.04, 0.2, jl));
        sea = mix(sea, vec3(0.12, 0.64, 0.84), smoothstep(0.24, 0.5, jl));
        vec3 isle = jarSat(jtex, 1.35) * 1.15;
        diffuseColor.rgb *= mix(isle, sea, smoothstep(0.35, 0.65, jwater));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.85, 0.42, smoothstep(0.35, 0.65, jwater));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Two crossing swells at unrelated scales, so no grid pattern shows up close.
          vec3 q = vObj * 70.0;
          float t = uTime;
          vec2 w = vec2(
            sin(q.x * 1.73 + q.z * 0.61 + t * 0.9) + 0.6 * sin(q.y * 3.71 - q.x * 1.3 - t * 0.7),
            sin(q.z * 1.91 - q.x * 0.43 - t * 0.8) + 0.6 * sin(q.y * 2.83 + q.z * 2.2 + t * 1.1));
          normal = normalize(normal + (w.x * vEastV + w.y * vNorthV) * 0.012 * smoothstep(0.35, 0.65, jwater));
        }`);
  });
}
