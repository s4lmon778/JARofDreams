import * as THREE from 'three';
import { feature } from 'topojson-client';
import { geoArea, geoCentroid, geoDistance } from 'd3-geo';
import world from 'world-atlas/countries-110m.json';
import meta from './countries.json';

export const EARTH_KM = 6371;
const DEG = Math.PI / 180;

/** Same convention as three-conic-polygon-geometry, so meshes and points agree. */
export function ll2v(lat, lng, r = 1, out = new THREE.Vector3()) {
  const phi = (90 - lat) * DEG;
  const theta = (90 - lng) * DEG;
  return out.set(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

export function v2ll(v) {
  const r = v.length() || 1;
  const lat = 90 - Math.acos(THREE.MathUtils.clamp(v.y / r, -1, 1)) / DEG;
  let lng = 90 - Math.atan2(v.z, v.x) / DEG;
  lng = ((lng + 540) % 360) - 180;
  return [lat, lng];
}

/** Great-circle distance in km between two [lng, lat] points. */
export const distKm = (a, b) => geoDistance(a, b) * EARTH_KM;

// Shapes in Natural Earth 110m that have no ISO numeric code.
const EXTRA = {
  'N. Cyprus': { name: 'Northern Cyprus', cca3: 'CYN', cca2: null, region: 'Asia', subregion: 'Western Asia' },
  Somaliland: { name: 'Somaliland', cca3: 'SOL', cca2: null, region: 'Africa', subregion: 'Eastern Africa' },
};

const slug = (s) => s.replace(/[^\w]+/g, '-');

function angularRadius(centroid, polygons) {
  let max = 0;
  for (const poly of polygons) {
    for (const p of poly[0]) max = Math.max(max, geoDistance(centroid, p));
  }
  return max;
}

/**
 * Builds the place tree: world → regions → subregions → countries → lands.
 * Every number shown in the UI (area, counts, sizes) comes from here.
 */
export function buildAtlas() {
  const fc = feature(world, world.objects.countries);
  const byNum = new Map(meta.filter((m) => m.ccn3).map((m) => [m.ccn3, m]));
  const byName = new Map(meta.map((m) => [m.name, m]));
  const byCca3 = new Map(meta.map((m) => [m.cca3, m]));

  const countries = [];
  for (const f of fc.features) {
    const nm = f.properties.name;
    let m = (f.id && byNum.get(f.id)) || byName.get(nm);
    if (!m && EXTRA[nm]) {
      m = { capital: null, capLatLng: null, languages: [], currencies: [], flag: '', population: null, ...EXTRA[nm] };
    }
    if (!m) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const centroid = geoCentroid(f);
    const lands = polys
      .map((coords) => {
        const g = { type: 'Polygon', coordinates: coords };
        const c = geoCentroid(g);
        return { coords, centroid: c, dir: ll2v(c[1], c[0]), area: geoArea(g) * EARTH_KM * EARTH_KM };
      })
      .sort((a, b) => b.area - a.area);
    const region = m.region || 'Other';
    const subregion = m.subregion || region;
    countries.push({
      kind: 'country',
      key: 'country:' + m.cca3,
      id: m.cca3,
      name: m.name,
      meta: m,
      live: null,
      region,
      subregion,
      feature: f,
      centroid,
      dir: ll2v(centroid[1], centroid[0]),
      area: lands.reduce((s, l) => s + l.area, 0),
      lands,
      angRadius: angularRadius(centroid, polys),
    });
  }

  const makeGroup = (kind, name, members, parent) => {
    const centroid = geoCentroid({ type: 'FeatureCollection', features: members.map((c) => c.feature) });
    const angRadius = Math.max(...members.map((c) => geoDistance(centroid, c.centroid) + c.angRadius * 0.6));
    return {
      kind, name, parent, members,
      key: `${kind}:${slug(name)}`,
      centroid,
      dir: ll2v(centroid[1], centroid[0]),
      angRadius: Math.min(angRadius, Math.PI / 2),
      area: members.reduce((s, c) => s + c.area, 0),
      children: [],
    };
  };

  const regionNames = [...new Set(countries.map((c) => c.region))].sort();
  const regions = regionNames.map((r) => makeGroup('region', r, countries.filter((c) => c.region === r), null));
  const subregions = [];
  for (const r of regions) {
    const names = [...new Set(r.members.map((c) => c.subregion))].sort();
    r.children = names.map((s) => makeGroup('subregion', s, r.members.filter((c) => c.subregion === s), r));
    subregions.push(...r.children);
  }
  const byKey = new Map();
  for (const n of [...regions, ...subregions, ...countries]) byKey.set(n.key, n);
  const worldNode = {
    kind: 'world', key: 'world', name: 'Earth', members: countries, children: regions,
    area: countries.reduce((s, c) => s + c.area, 0), centroid: [0, 20], dir: ll2v(20, 0), angRadius: Math.PI / 2,
  };
  byKey.set('world', worldNode);

  return {
    world: worldNode,
    countries,
    regions,
    subregions,
    byKey,
    allMeta: meta,
    metaByCca3: byCca3,
    regionOf: (c) => regions.find((r) => r.name === c.region),
    subregionOf: (c) => subregions.find((s) => s.name === c.subregion && s.parent.name === c.region),
    country: (cca3) => byKey.get('country:' + cca3),
  };
}

/** Path from the world down to a node: [world, region, subregion, country]. */
export function pathOf(atlas, node) {
  if (!node || node.kind === 'world') return [atlas.world];
  if (node.kind === 'region') return [atlas.world, node];
  if (node.kind === 'subregion') return [atlas.world, node.parent, node];
  const s = atlas.subregionOf(node);
  return [atlas.world, s.parent, s, node];
}

export function population(node) {
  if (node.kind === 'country') return node.live?.pop ?? node.meta.population ?? null;
  let sum = 0;
  for (const c of node.members) sum += c.live?.pop ?? c.meta.population ?? 0;
  return sum || null;
}
