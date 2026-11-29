// Quality tiers. "auto" starts from a guess about the device and then keeps adjusting the
// render resolution (dynamic resolution) to hold ~60 fps, stepping the tier down if even the
// lowest resolution isn't enough.
export const TIERS = {
  low: { cap: 1.0, min: 0.5, shadows: false, map: 0, lite: true, rings: false, satEvery: 4, labelEvery: 2, comets: 3, sea: 30 },
  medium: { cap: 1.25, min: 0.6, shadows: true, map: 1024, lite: false, rings: true, satEvery: 2, labelEvery: 1, comets: 5, sea: 52 },
  high: { cap: 2.0, min: 1.0, shadows: true, map: 2048, lite: false, rings: true, satEvery: 1, labelEvery: 1, comets: 6, sea: 72 },
};
export const ORDER = ['low', 'medium', 'high'];

/** A first guess from the GPU name and device: software renderers and phones start low. */
export function guessTier(renderer) {
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  } catch { /* ignore */ }
  const mobile = /android|iphone|ipad|mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 900);
  const mem = navigator.deviceMemory || 8;
  const cores = navigator.hardwareConcurrency || 8;
  if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(gpu)) return 'low';
  if (mobile && (mem <= 4 || cores <= 4)) return 'low';
  if (mobile || /intel|mali|adreno|powervr|videocore|apple gpu/.test(gpu) || mem <= 4) return 'medium';
  return 'high';
}
