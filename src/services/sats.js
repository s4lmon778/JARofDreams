import { twoline2satrec, propagate, gstime, eciToGeodetic, degreesLat, degreesLong } from '../vendor/sgp4.js';
import snapshot from '../data/tle-snapshot.json';

// Real satellites from their orbital elements (TLEs). The Pages build fetches fresh
// elements from CelesTrak every few hours into sats/tle.json; if that's missing we
// ask CelesTrak directly, and failing that use the bundled snapshot.

const BASE = import.meta.env.BASE_URL;

async function fetchElements() {
  try {
    const r = await fetch(`${BASE}sats/tle.json`, { cache: 'no-cache' });
    if (r.ok) {
      const d = await r.json();
      if (d.sats?.length) return { ...d, source: 'CelesTrak (site build)' };
    }
  } catch { /* fall through */ }
  try {
    const sats = await Promise.all(snapshot.sats.map(async (s) => {
      const t = await (await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${s.id}&FORMAT=TLE`)).text();
      const lines = t.split(/\r?\n/).map((l) => l.trim());
      const l1 = lines.find((l) => l.startsWith('1 ')), l2 = lines.find((l) => l.startsWith('2 '));
      return l1 && l2 ? { ...s, l1, l2 } : s;
    }));
    return { updated: new Date().toISOString(), sats, source: 'CelesTrak (live)' };
  } catch {
    return { ...snapshot, source: 'bundled snapshot' };
  }
}

export async function loadSatellites() {
  const data = await fetchElements();
  return {
    updated: data.updated,
    source: data.source,
    sats: data.sats.map((s) => ({ ...s, rec: twoline2satrec(s.l1, s.l2) })),
  };
}

/** Position of a satellite at a date: latitude, longitude, altitude (km) and speed (km/s). */
export function positionAt(sat, date) {
  const pv = propagate(sat.rec, date);
  if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
  const geo = eciToGeodetic(pv.position, gstime(date));
  const v = pv.velocity;
  return {
    lat: degreesLat(geo.latitude),
    lng: degreesLong(geo.longitude),
    alt: geo.height,
    speed: Math.hypot(v.x, v.y, v.z),
  };
}

/** Minutes per orbit, from the mean motion in the elements. */
export const periodMin = (sat) => (2 * Math.PI) / sat.rec.no;
