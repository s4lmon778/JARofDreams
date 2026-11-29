import { geoArea, geoCentroid, geoContains, geoDistance } from 'd3-geo';
import { ll2v, EARTH_KM } from '../data/geo.js';

// Official subdivisions, level by level, from geoBoundaries (gbOpen, CC BY 4.0):
// https://www.geoboundaries.org — each country's own hierarchy (ADM1 states/provinces/
// regions, ADM2 counties/districts, ADM3 ..., as deep as the country publishes).

const API = 'https://www.geoboundaries.org/api/current/gbOpen/';
const levelsCache = new Map();

// Some files carry the country's name where the level's name should be; fill in the real ones.
const LEVEL_NAMES = {
  // geoBoundaries' second level for China is county-level (Guangdong has 91), not the 21 prefectures.
  CHN: { 1: 'Provinces', 2: 'Counties', 3: 'Townships' },
};
const notALevelName = (c) => !c || /republic|kingdom|federation|commonwealth|emirates|people|state of|united/i.test(c);
const featureCache = new Map();
const MAX_UNITS = 6000;

/** Plural label for a level, e.g. "states and territories", "counties". */
export function levelLabel(level) {
  if (!level) return 'divisions';
  const c = (level.canonical || '').trim();
  if (c && !/^ADM\d$/i.test(c) && !/unknown/i.test(c)) return c.toLowerCase();
  return `${['', 'first', 'second', 'third', 'fourth', 'fifth'][level.adm] || 'next'}-level divisions`;
}

/** Singular-ish label for one unit of a level, e.g. "State", "County". */
export function unitLabel(level) {
  const p = levelLabel(level).split(/ and |,|\//)[0].trim();
  const s = p.replace(/ies$/, 'y').replace(/(ss)es$/, '$1').replace(/([^s])s$/, '$1');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** All official levels below the country (ADM1, ADM2, ...) that are small enough to draw. */
export async function adminLevels(iso3) {
  if (levelsCache.has(iso3)) return levelsCache.get(iso3);
  const p = (async () => {
    let list = null;
    try { list = JSON.parse(localStorage.getItem('jar.gb2.' + iso3) || 'null'); } catch { /* ignore */ }
    if (!list) {
      const res = await fetch(`${API}${iso3}/ALL/`);
      if (!res.ok) return [];
      const json = await res.json();
      list = (Array.isArray(json) ? json : [json])
        .map((l) => ({ adm: +String(l.boundaryType).replace(/\D/g, ''), canonical: l.boundaryCanonical, count: +l.admUnitCount, url: l.simplifiedGeometryGeoJSON, source: l.boundarySource, year: l.boundaryYearRepresented }))
        .filter((l) => l.adm >= 1 && l.url && l.count > 1 && l.count <= MAX_UNITS)
        .sort((a, b) => a.adm - b.adm)
        .map((l) => ({ ...l, canonical: LEVEL_NAMES[iso3]?.[l.adm] || (notALevelName(l.canonical) ? null : l.canonical) }));
      try { localStorage.setItem('jar.gb2.' + iso3, JSON.stringify(list)); } catch { /* ignore */ }
    }
    return list;
  })().catch(() => []);
  levelsCache.set(iso3, p);
  return p;
}

// ------------------------------------------------------------------ geometry clean-up
function simplifyRing(ring, tol) {
  if (ring.length <= 8) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = ring[a], [bx, by] = ring[b];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-12;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = ring[i];
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > best) { best = d; bi = i; }
    }
    if (best > t2) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  const out = ring.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : null;
}

/** d3 wants exterior rings clockwise; GeoJSON files often wind them the other way. */
function rewind(poly) {
  const g = { type: 'Polygon', coordinates: poly };
  if (geoArea(g) > 2 * Math.PI) return poly.map((r) => r.slice().reverse());
  return poly;
}

function cleanPolygons(geometry, tol) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  const out = [];
  for (const poly of polys) {
    const rings = poly.map((r) => simplifyRing(r, tol)).filter(Boolean);
    if (!rings.length) continue;
    out.push(rewind(rings));
  }
  // Keep the shapes that matter: drop slivers under 0.2% of the unit's largest piece.
  const areas = out.map((p) => geoArea({ type: 'Polygon', coordinates: p }));
  const max = Math.max(0, ...areas);
  return out.filter((_, i) => areas[i] >= max * 0.002);
}

async function loadFeatures(iso3, level) {
  const key = iso3 + ':' + level.adm;
  if (featureCache.has(key)) return featureCache.get(key);
  const p = (async () => {
    const res = await fetch(level.url);
    if (!res.ok) throw new Error('geoBoundaries ' + res.status);
    const json = await res.json();
    // Coarser shapes for big top-level units, finer for small local ones.
    const tol = level.adm === 1 ? 0.02 : level.adm === 2 ? 0.008 : 0.003;
    return json.features
      .map((f) => {
        const polys = cleanPolygons(f.geometry || {}, tol);
        if (!polys.length) return null;
        const feature = { type: 'Feature', properties: f.properties, geometry: { type: 'MultiPolygon', coordinates: polys } };
        return { props: f.properties || {}, polys, feature };
      })
      .filter(Boolean);
  })();
  featureCache.set(key, p);
  p.catch(() => featureCache.delete(key));
  return p;
}

// ------------------------------------------------------------------ units
const unitByKey = new Map();
export const getUnit = (key) => unitByKey.get(key);

// Known slips in the source data, fixed by name.
const NAME_FIXES = {
  CHN: { 'Guangzhou Province': 'Guangdong Province', 'Ningxia Ningxia Hui Autonomous Region': 'Ningxia Hui Autonomous Region' },
};

function makeUnit(f, level, country, parent, i) {
  const fix = NAME_FIXES[country.id]?.[f.props.shapeName];
  if (fix) f.props = { ...f.props, shapeName: fix };
  const centroid = geoCentroid(f.feature);
  let ang = 0;
  for (const poly of f.polys) for (const p of poly[0]) ang = Math.max(ang, geoDistance(centroid, p));
  const id = f.props.shapeID || f.props.shapeISO || `${level.adm}-${i}`;
  const u = {
    kind: 'unit',
    key: `unit:${country.id}:${level.adm}:${id}`,
    id,
    name: f.props.shapeName || `${unitLabel(level)} ${i + 1}`,
    iso: f.props.shapeISO || '',
    adm: level.adm,
    level,
    country,
    parent,
    feature: f.feature,
    lands: f.polys.map((coords) => {
      const g = { type: 'Polygon', coordinates: coords };
      const c = geoCentroid(g);
      return { coords, centroid: c, dir: ll2v(c[1], c[0]), area: geoArea(g) * EARTH_KM * EARTH_KM };
    }),
    centroid,
    dir: ll2v(centroid[1], centroid[0]),
    area: geoArea(f.feature) * EARTH_KM * EARTH_KM,
    angRadius: Math.min(Math.PI / 2, ang),
    children: null,
  };
  unitByKey.set(u.key, u);
  return u;
}

/** The next official level below `node` (a country or a unit), or null if there isn't one. */
export async function nextLevel(node) {
  const country = node.kind === 'country' ? node : node.country;
  const levels = await adminLevels(country.id);
  const adm = node.kind === 'country' ? 0 : node.adm;
  return levels.find((l) => l.adm > adm) || null;
}

/** Splits a country or unit into its official parts at the next level. */
export async function childrenOf(node) {
  if (node.children) return node.children;
  const country = node.kind === 'country' ? node : node.country;
  const level = await nextLevel(node);
  if (!level) { node.children = []; return []; }
  const feats = await loadFeatures(country.id, level);
  let mine = feats;
  if (node.kind === 'unit') {
    // A child belongs to this unit if a point well inside the child's biggest piece is inside the unit.
    mine = feats.filter((f) => {
      const biggest = f.polys.reduce((a, p) => (geoArea({ type: 'Polygon', coordinates: p }) > geoArea({ type: 'Polygon', coordinates: a }) ? p : a), f.polys[0]);
      const pt = geoCentroid({ type: 'Polygon', coordinates: biggest });
      return geoContains(node.feature, pt);
    });
  }
  node.children = mine.map((f, i) => makeUnit(f, level, country, node, i));
  node.childLevel = level;
  return node.children;
}

/** Path of units from the country down to `u` (excluding the country). */
export function unitPath(u) {
  const out = [];
  for (let n = u; n && n.kind === 'unit'; n = n.parent) out.unshift(n);
  return out;
}
