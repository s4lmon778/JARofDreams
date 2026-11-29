import { geoArea, geoBounds, geoCentroid, geoContains, geoDistance } from 'd3-geo';
import pc from 'polygon-clipping';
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
    try { list = JSON.parse(localStorage.getItem('jar.gb3.' + iso3) || 'null'); } catch { /* ignore */ }
    if (!list) {
      const res = await fetch(`${API}${iso3}/ALL/`);
      if (!res.ok) return [];
      const json = await res.json();
      list = (Array.isArray(json) ? json : [json])
        .map((l) => ({ adm: +String(l.boundaryType).replace(/\D/g, ''), canonical: l.boundaryCanonical, count: +l.admUnitCount, url: l.simplifiedGeometryGeoJSON, source: l.boundarySource, year: l.boundaryYearRepresented }))
        .filter((l) => l.adm >= 1 && l.url && l.count > 1 && l.count <= MAX_UNITS)
        .sort((a, b) => a.adm - b.adm)
        // Some countries publish the same level twice (the UK's ADM2 and ADM3 are identical).
        .filter((l, i, all) => i === 0 || l.count !== all[i - 1].count)
        .map((l) => ({ ...l, canonical: LEVEL_NAMES[iso3]?.[l.adm] || (notALevelName(l.canonical) ? null : l.canonical) }));
      try { localStorage.setItem('jar.gb3.' + iso3, JSON.stringify(list)); } catch { /* ignore */ }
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

/**
 * The next level below `node` (a country or a unit), or null if there isn't one. Official
 * geoBoundaries levels first; below the deepest of those, cities and towns from local sources.
 */
export async function nextLevel(node) {
  const country = node.kind === 'country' ? node : node.country;
  const levels = await adminLevels(country.id);
  const adm = node.kind === 'country' ? 0 : node.adm;
  const official = levels.find((l) => l.adm > adm);
  if (official) return official;
  if (node.kind !== 'unit' || node.noLocal || node.area > MAX_LOCAL_KM2) return null;
  return localLevel(node);
}

/** Splits a country or unit into its official parts at the next level. */
export async function childrenOf(node) {
  if (node.children) return node.children;
  const country = node.kind === 'country' ? node : node.country;
  const level = await nextLevel(node);
  if (!level) { node.children = []; return []; }
  if (level.local) return localChildren(node, level);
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

// ------------------------------------------------------------------ below the official data
// geoBoundaries stops at counties in the US (and at districts or similar in many countries).
// Below that, cities and towns come from:
//   US: the Census Bureau's TIGERweb (incorporated places and census-designated places).
//   Elsewhere: OpenStreetMap administrative boundaries via the Overpass API.
// Only the unit being broken down is fetched. Pieces are clipped to the parent, and whatever
// no city covers becomes one "rest of" piece so the parent stays whole.

const MAX_LOCAL_KM2 = 250000; // don't ask for every town in something the size of a big state
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/';
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const localCache = new Map();

function localLevel(node) {
  const usa = node.country.id === 'USA';
  return {
    adm: node.adm + 1,
    local: usa ? 'tiger' : 'osm',
    canonical: usa ? 'cities and towns' : 'local divisions',
    via: usa ? 'the US Census Bureau' : 'OpenStreetMap',
    source: usa ? 'US Census Bureau TIGERweb' : '© OpenStreetMap contributors (ODbL)',
    count: 0,
  };
}

const bboxOf = (feature) => {
  const [[w, s], [e, n]] = geoBounds(feature);
  return { w, s, e, n };
};

/** Largest piece's inner point: the test for "this place belongs inside that unit". */
function anchorOf(polys) {
  const biggest = polys.reduce((a, p) => (geoArea({ type: 'Polygon', coordinates: p }) > geoArea({ type: 'Polygon', coordinates: a }) ? p : a), polys[0]);
  return geoCentroid({ type: 'Polygon', coordinates: biggest });
}

async function fetchWithTimeout(url, opts = {}, ms = 25000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(timer); }
}

// ---- US: TIGERweb
async function tigerPlaces(node) {
  const b = bboxOf(node.feature);
  const env = [b.w, b.s, b.e, b.n].map((v) => v.toFixed(4)).join(',');
  const q = `query?where=1%3D1&geometry=${env}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
    '&outFields=NAME,BASENAME,GEOID&returnGeometry=true&outSR=4326&maxAllowableOffset=0.0004&f=geojson';
  // 4 = incorporated places (cities, towns, villages), 5 = census-designated places (named communities)
  const layers = await Promise.all([4, 5].map(async (id) => {
    const res = await fetchWithTimeout(TIGER + id + '/' + q);
    if (!res.ok) throw new Error('TIGERweb ' + res.status);
    return (await res.json()).features || [];
  }));
  return layers.flat().map((f) => ({ name: f.properties.BASENAME || f.properties.NAME, id: 'tiger-' + f.properties.GEOID, geometry: f.geometry }));
}

// ---- elsewhere: OpenStreetMap
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
/** Join a relation's ways into closed rings. */
function rings(members, role) {
  const segs = members
    .filter((m) => m.type === 'way' && m.geometry && (m.role === role || (role === 'outer' && !m.role)))
    .map((m) => m.geometry.map((p) => [p.lon, p.lat]));
  const out = [];
  while (segs.length) {
    let ring = segs.shift();
    for (let guard = 0; !same(ring[0], ring[ring.length - 1]) && guard < 5000; guard++) {
      const end = ring[ring.length - 1];
      let i = segs.findIndex((s) => same(s[0], end));
      if (i >= 0) { ring = ring.concat(segs.splice(i, 1)[0].slice(1)); continue; }
      i = segs.findIndex((s) => same(s[s.length - 1], end));
      if (i >= 0) { ring = ring.concat(segs.splice(i, 1)[0].reverse().slice(1)); continue; }
      break;
    }
    if (ring.length >= 4 && same(ring[0], ring[ring.length - 1])) out.push(ring);
  }
  return out;
}

async function osmPlaces(node) {
  const b = bboxOf(node.feature);
  // Admin levels below this unit: deeper than the unit's own OSM level when we know it.
  const from = node.osmLevel ? node.osmLevel + 1 : 5;
  const levels = [];
  for (let l = from; l <= Math.min(11, from + (node.osmLevel ? 3 : 6)); l++) levels.push(l);
  const query = `[out:json][timeout:25];rel["boundary"="administrative"]["admin_level"~"^(${levels.join('|')})$"](${b.s},${b.w},${b.n},${b.e});out geom qt;`;
  let json = null, lastErr = null;
  for (const url of OVERPASS) {
    try {
      const res = await fetchWithTimeout(url, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, 30000);
      if (!res.ok) { lastErr = new Error('Overpass ' + res.status); continue; }
      json = await res.json();
      break;
    } catch (err) { lastErr = err; }
  }
  if (!json) throw lastErr || new Error('Overpass unavailable');
  const out = [];
  for (const el of json.elements || []) {
    if (el.type !== 'relation' || !el.members) continue;
    const outer = rings(el.members, 'outer');
    if (!outer.length) continue;
    const inner = rings(el.members, 'inner');
    let coords;
    try { coords = inner.length ? pc.difference(outer.map((r) => [r]), ...inner.map((r) => [r])) : outer.map((r) => [r]); } catch { coords = outer.map((r) => [r]); }
    const t = el.tags || {};
    const labels = {};
    for (const [k, v] of Object.entries(t)) { const m = /^name:([a-z]{2})$/.exec(k); if (m) labels[m[1]] = v; }
    out.push({ name: t['name:en'] || t.name || 'Unnamed', id: 'osm-' + el.id, level: +t.admin_level, labels, local: t.name, geometry: { type: 'MultiPolygon', coordinates: coords } });
  }
  return out;
}

async function localChildren(node, level) {
  const country = node.country;
  let found = localCache.get(node.key);
  if (!found) {
    const p = level.local === 'tiger' ? tigerPlaces(node) : osmPlaces(node);
    localCache.set(node.key, p);
    p.catch(() => localCache.delete(node.key));
    found = p;
  }
  let raw = await found;
  const parentArea = geoArea(node.feature);
  // Clean each place and keep those whose middle lies inside this unit (and that aren't the unit itself).
  let feats = raw.map((r) => {
    const polys = cleanPolygons(r.geometry || {}, 0.0006);
    if (!polys.length) return null;
    const feature = { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: polys } };
    return { ...r, polys, feature, area: geoArea(feature) };
  }).filter((f) => f && f.area < parentArea * 0.85 && geoContains(node.feature, anchorOf(f.polys)));
  if (level.local === 'osm') {
    // OSM nests several levels (districts, municipalities, wards): use the shallowest one that
    // actually splits this unit into two or more parts.
    const by = new Map();
    for (const f of feats) (by.get(f.level) || by.set(f.level, []).get(f.level)).push(f);
    const pick = [...by.keys()].sort((a, b) => a - b).find((l) => by.get(l).length >= 2);
    feats = pick ? by.get(pick) : [];
    if (pick) level = { ...level, osmLevel: pick, canonical: osmLevelName(country.id, pick) };
  }
  // Duplicates (TIGER lists a few places in both layers): keep the first of each id.
  const seen = new Set();
  feats = feats.filter((f) => !seen.has(f.id) && seen.add(f.id));
  if (!feats.length) { node.noLocal = true; node.children = []; return []; }

  // Clip every place to the parent, then add what's left over as one piece.
  const parent = node.feature.geometry.coordinates;
  const parts = [];
  for (const f of feats) {
    let coords = f.polys;
    try { coords = pc.intersection(f.polys, parent); } catch { /* keep unclipped */ }
    const polys = cleanPolygons({ type: 'MultiPolygon', coordinates: coords }, 0.0004);
    if (polys.length) parts.push({ f, polys });
  }
  try {
    const rest = pc.difference(parent, ...parts.map((p) => p.polys));
    const polys = cleanPolygons({ type: 'MultiPolygon', coordinates: rest }, 0.0004);
    const restArea = polys.reduce((s, p) => s + geoArea({ type: 'Polygon', coordinates: p }), 0);
    if (polys.length && restArea > parentArea * 0.03) {
      const name = level.local === 'tiger' ? `Unincorporated ${node.name}` : `Rest of ${node.name}`;
      parts.push({ f: { name, id: 'rest-' + node.id, rest: true }, polys });
    }
  } catch { /* no remainder piece */ }

  level = { ...level, count: parts.length };
  node.children = parts.map(({ f, polys }, i) => {
    const feature = { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: polys } };
    const u = makeUnit({ props: { shapeName: f.name, shapeID: f.id }, polys, feature }, level, country, node, i);
    if (level.osmLevel) u.osmLevel = level.osmLevel;
    if (f.rest) u.noLocal = true;
    if (f.labels && Object.keys(f.labels).length) u.osmNames = f.labels;
    return u;
  });
  node.childLevel = level;
  return node.children;
}

/** What OSM's admin levels usually hold, for the label ("municipalities", "wards"...). */
function osmLevelName(iso3, l) {
  if (l <= 6) return 'districts';
  if (l === 7) return 'municipalities and districts';
  if (l === 8) return 'cities, towns and municipalities';
  if (l === 9) return 'boroughs and wards';
  return 'neighbourhoods';
}
