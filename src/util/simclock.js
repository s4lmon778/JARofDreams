// One clock for everything that depends on the real time of day: satellite
// positions and the day/night line. It runs at real time by default and can be
// sped up (time warp) without jumping.

const DEG = Math.PI / 180;

export const sim = {
  warp: 1,
  base: Date.now(),
  realAt: performance.now(),
  now() {
    return new Date(this.base + (performance.now() - this.realAt) * this.warp);
  },
  setWarp(w) {
    this.base = this.now().getTime();
    this.realAt = performance.now();
    this.warp = w;
  },
  reset() {
    this.base = Date.now();
    this.realAt = performance.now();
    this.warp = 1;
  },
};

/** Sub-solar point (lat, lng in degrees) for a date — the spot where the sun is overhead. */
export function subsolar(date) {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0; // days since J2000
  const g = (357.529 + 0.98560028 * d) * DEG;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const e = (23.439 - 0.00000036 * d) * DEG;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / DEG;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) / DEG;
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  let lng = ra - gmst * 15;
  lng = ((lng % 360) + 540) % 360 - 180;
  return { lat: dec, lng };
}
