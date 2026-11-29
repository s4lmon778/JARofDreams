import { geoContains } from 'd3-geo';
import { population } from '../data/geo.js';
import { compact, km2, km, money, esc } from '../ui/format.js';

// Fun facts come from three places, each tagged in the list:
//   computed  — measured from this globe's own shapes and data (areas, borders, antipodes, ranks)
//   live      — World Bank indicators and Open-Meteo weather, ranked against every country
//   Wikidata / Wikipedia — highest peaks, founding dates, driving side, anthems, summaries

const EARTH_DIAMETER_KM = 12742;

const pop = (c) => c.live?.pop ?? c.meta.population ?? null;
const ord = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const pick = (list, f) => list.reduce((best, c) => (f(c) != null && (best == null || f(c) > f(best)) ? c : best), null);
const fact = (icon, html, src) => ({ icon, html, src, text: html.replace(/<[^>]+>/g, '') });

export function oceanAt(lat, lng) {
  if (lat < -58) return 'Southern Ocean';
  if (lat > 68) return 'Arctic Ocean';
  if (lng > 20 && lng < 120 && lat < 28) return 'Indian Ocean';
  if (lng >= 120 && lng < 147 && lat < -10) return 'Indian Ocean';
  if (lng > -70 && lng <= 20) return 'Atlantic Ocean';
  if (lng > -100 && lng <= -70 && lat > 8) return 'Atlantic Ocean';
  return 'Pacific Ocean';
}

function rank(list, value, self) {
  const vals = list.map(value).filter((v) => v != null && Number.isFinite(v)).sort((a, b) => b - a);
  const v = value(self);
  if (v == null) return null;
  return { r: vals.indexOf(v) + 1, n: vals.length };
}

/** Facts measured from the globe itself — instant, no network. */
export function computedFacts(node, { atlas, weatherFor }) {
  const out = [];
  if (node.kind === 'unit') return unitFacts(node, atlas);
  const all = atlas.countries;
  const worldArea = atlas.world.area;
  const temps = all.map((c) => weatherFor(c)?.temp).filter(Number.isFinite);

  if (node.kind === 'country') {
    const c = node;
    const m = c.meta;
    // Size twin
    const others = atlas.allMeta.filter((x) => x.cca3 !== c.id && x.area > 0);
    const area = m.area || c.area;
    const twin = others.reduce((b, x) => (Math.abs(Math.log(x.area / area)) < Math.abs(Math.log(b.area / area)) ? x : b), others[0]);
    if (twin) out.push(fact('⚖', `About the same size as <b>${esc(twin.name)}</b> — ${km2(area)} vs ${km2(twin.area)}.`, 'computed'));
    const russia = atlas.country('RUS');
    if (c.id === 'RUS') out.push(fact('🗺', `The largest country on Earth: <b>${((c.area / worldArea) * 100).toFixed(1)}%</b> of all the land on this globe.`, 'computed'));
    else if (russia && area < russia.area / 2) out.push(fact('🧩', `Russia could hold <b>${compact(Math.round(russia.area / area), 0)}</b> of it.`, 'computed'));

    // Density
    const dens = (x) => (pop(x) && x.area ? pop(x) / x.area : null);
    const d = rank(all, dens, c);
    if (d) out.push(fact('👥', `<b>${dens(c) >= 10 ? Math.round(dens(c)) : dens(c).toFixed(1)}</b> people per km² — the ${ord(d.r)} most crowded of ${d.n} countries on the map.`, 'computed'));

    // Neighbours
    const names = (m.borders || []).map((b) => atlas.metaByCca3.get(b)?.name).filter(Boolean);
    if (m.landlocked) {
      const allLocked = (m.borders || []).every((b) => atlas.metaByCca3.get(b)?.landlocked);
      out.push(fact('⛰', allLocked && names.length ? `<b>Doubly landlocked</b>: every one of its neighbours is landlocked too. You cross two borders to reach the sea.` : `<b>Landlocked</b> — no coastline at all.`, 'computed'));
    }
    if (names.length) out.push(fact('🤝', `Shares land borders with <b>${names.length}</b> ${names.length === 1 ? 'country' : 'countries'}: ${esc(names.slice(0, 7).join(', '))}${names.length > 7 ? ` and ${names.length - 7} more` : ''}.`, 'computed'));
    else if (!m.landlocked) out.push(fact('🏝', `No land borders at all — every neighbour is across the water.`, 'computed'));

    // Antipode
    const [lng, lat] = c.centroid;
    const anti = [lng > 0 ? lng - 180 : lng + 180, -lat];
    const other = all.find((x) => geoContains(x.feature, anti));
    out.push(fact('🕳', `Tunnel <b>${km(EARTH_DIAMETER_KM)}</b> straight through the core from the middle of ${esc(c.name)} and you'd come out in <b>${esc(other ? other.name : 'the ' + oceanAt(anti[1], anti[0]))}</b>.`, 'computed'));

    // Lands
    if (c.lands.length > 1) out.push(fact('🧱', `Made of <b>${c.lands.length}</b> separate landmasses on this map; the biggest holds ${((c.lands[0].area / c.area) * 100).toFixed(0)}% of the land.`, 'computed'));

    // Capital vs Equator
    const cap = m.capLatLng;
    if (cap && m.capital) out.push(fact('🧭', `${esc(m.capital)} sits <b>${km(Math.abs(cap[0]) * 111.2)}</b> ${cap[0] >= 0 ? 'north' : 'south'} of the Equator.`, 'computed'));

    // Weather now
    const w = weatherFor(c);
    if (w && Number.isFinite(w.temp) && temps.length) {
      const p = Math.round((temps.filter((t) => t < w.temp).length / temps.length) * 100);
      out.push(fact('🌡', `Right now ${esc(m.capital || c.name)} is <b>${Math.round(w.temp)}°</b> — warmer than ${p}% of the world's capitals.`, 'live · Open-Meteo'));
    }

    // World Bank ranks
    const le = rank(all, (x) => x.live?.lifeExp ?? null, c);
    if (le) out.push(fact('🕰', `People live <b>${c.live.lifeExp.toFixed(1)} years</b> on average — ${ord(le.r)} longest of ${le.n}.`, 'live · World Bank'));
    const gdp = rank(all, (x) => x.live?.gdpPc ?? null, c);
    if (gdp) out.push(fact('💰', `GDP per person is <b>${money(c.live.gdpPc)}</b> — ${ord(gdp.r)} of ${gdp.n}.`, 'live · World Bank'));
    const share = pop(c) && population(atlas.world) ? population(atlas.world) / pop(c) : null;
    if (share) out.push(fact('🌍', share < 1000 ? `About <b>1 in ${Math.round(share)}</b> people on Earth lives here.` : `Fewer than 1 in 1,000 people on Earth live here.`, 'computed'));

    if (m.idd || m.tld) out.push(fact('☎', `${m.idd ? `Dial <b>${esc(m.idd)}</b> to call` : ''}${m.idd && m.tld ? ', and its' : 'Its'} websites end in <b>${esc(m.tld || '')}</b>.`, 'computed'));
    return out;
  }

  // Regions, subregions and the world
  const members = node.members;
  const big = pick(members, (c) => c.area);
  const small = pick(members, (c) => -c.area);
  if (big && small && big !== small) out.push(fact('⚖', `Biggest: <b>${esc(big.name)}</b> (${km2(big.area)}). Smallest on the map: <b>${esc(small.name)}</b> (${km2(small.area)}).`, 'computed'));
  const most = pick(members, pop);
  const least = pick(members, (c) => (pop(c) ? -pop(c) : null));
  if (most && least && most !== least) out.push(fact('👥', `Most people: <b>${esc(most.name)}</b> (${compact(pop(most))}). Fewest: <b>${esc(least.name)}</b> (${compact(pop(least))}).`, 'live · World Bank'));
  const dens = pick(members, (c) => (pop(c) && c.area ? pop(c) / c.area : null));
  if (dens) out.push(fact('🏙', `Most crowded: <b>${esc(dens.name)}</b>, ${Math.round(pop(dens) / dens.area)} people per km².`, 'computed'));
  if (node.kind !== 'world') {
    out.push(fact('🗺', `Covers <b>${((node.area / worldArea) * 100).toFixed(1)}%</b> of the land on this globe.`, 'computed'));
    const p = population(node);
    const wp = population(atlas.world);
    if (p && wp) out.push(fact('🌍', `<b>${((p / wp) * 100).toFixed(1)}%</b> of humanity lives here — about 1 in ${Math.max(1, Math.round(wp / p))} people.`, 'computed'));
  }
  const withW = members.map((c) => [c, weatherFor(c)]).filter(([, w]) => w && Number.isFinite(w.temp));
  if (withW.length > 1) {
    withW.sort((a, b) => b[1].temp - a[1].temp);
    const [hc, hw] = withW[0];
    const [cc, cw] = withW[withW.length - 1];
    out.push(fact('🌡', `Right now the warmest capital is <b>${esc(hc.meta.capital || hc.name)}</b> at ${Math.round(hw.temp)}°, the coldest <b>${esc(cc.meta.capital || cc.name)}</b> at ${Math.round(cw.temp)}° — a ${Math.round(hw.temp - cw.temp)}° spread.`, 'live · Open-Meteo'));
  }
  const langs = new Set(members.flatMap((c) => c.meta.languages || []));
  const curr = new Set(members.flatMap((c) => c.meta.currencies || []));
  if (langs.size) out.push(fact('🗣', `<b>${langs.size}</b> official languages and <b>${curr.size}</b> currencies across ${members.length} countries.`, 'computed'));
  const locked = members.filter((c) => c.meta.landlocked);
  if (locked.length) out.push(fact('⛰', `<b>${locked.length}</b> ${locked.length === 1 ? 'country is' : 'countries are'} landlocked: ${esc(locked.slice(0, 6).map((c) => c.name).join(', '))}${locked.length > 6 ? '…' : ''}.`, 'computed'));
  const islands = members.filter((c) => !c.meta.landlocked && !(c.meta.borders || []).length);
  if (islands.length) out.push(fact('🏝', `<b>${islands.length}</b> ${islands.length === 1 ? 'country has' : 'countries have'} no land border at all.`, 'computed'));
  const lands = members.reduce((s, c) => s + c.lands.length, 0);
  out.push(fact('🧱', `Takes apart into <b>${lands}</b> separate landmasses on this map.`, 'computed'));
  return out;
}

// ------------------------------------------------------------------ Wikidata + Wikipedia
const SPARQL = 'https://query.wikidata.org/sparql';

function cacheGet(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function cacheSet(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* full */ }
}

async function sparql(query) {
  const res = await fetch(`${SPARQL}?format=json&query=${encodeURIComponent(query)}`, { headers: { accept: 'application/sparql-results+json' } });
  if (!res.ok) throw new Error('Wikidata ' + res.status);
  return (await res.json()).results.bindings;
}

const yearOf = (iso) => {
  const m = /^(-?)(\d+)-/.exec(iso || '');
  if (!m) return null;
  const y = +m[2];
  return m[1] ? `${y} BC` : String(y);
};

/** Facts for an official unit, measured from its boundary. */
function unitFacts(u, atlas) {
  const out = [];
  const sibs = u.parent.children || [];
  const countryArea = u.country.meta.area || u.country.area;
  const twin = atlas.allMeta.filter((x) => x.area > 0).reduce((b, x) => (Math.abs(Math.log(x.area / u.area)) < Math.abs(Math.log(b.area / u.area)) ? x : b));
  out.push(fact('⚖', `About the size of <b>${esc(twin.name)}</b> — ${km2(u.area)} vs ${km2(twin.area)}.`, 'computed'));
  out.push(fact('🧩', `<b>${((u.area / countryArea) * 100).toFixed(u.area / countryArea < 0.01 ? 2 : 1)}%</b> of ${esc(u.country.name)}'s area.`, 'computed'));
  if (sibs.length > 1) {
    const r = sibs.slice().sort((a, b) => b.area - a.area).indexOf(u) + 1;
    out.push(fact('📏', r === 1 ? `The largest of ${esc(u.parent.name)}'s ${sibs.length} ${esc(u.level.canonical?.toLowerCase() || 'divisions')}.` : `The ${ord(r)} largest of ${sibs.length} in ${esc(u.parent.name)}.`, 'computed'));
  }
  if (u.lands.length > 1) out.push(fact('🏝', `Made of <b>${u.lands.length}</b> separate pieces of land.`, 'computed'));
  const [lng, lat] = u.centroid;
  const anti = [lng > 0 ? lng - 180 : lng + 180, -lat];
  const other = atlas.countries.find((x) => geoContains(x.feature, anti));
  out.push(fact('🕳', `Tunnel straight down from the middle of ${esc(u.name)} and you'd come out in <b>${esc(other ? other.name : 'the ' + oceanAt(anti[1], anti[0]))}</b>.`, 'computed'));
  out.push(fact('🧭', `Its centre sits <b>${km(Math.abs(lat) * 111.2)}</b> ${lat >= 0 ? 'north' : 'south'} of the Equator.`, 'computed'));
  return out;
}

export async function wikidataFacts(node, atlas) {
  if (node.kind === 'unit') return { facts: [], article: null };
  const key = 'jar.wd.v1.' + node.key;
  let data = cacheGet(key);
  if (!data) {
    if (node.kind === 'country') {
      const rows = await sparql(`SELECT ?inception ?peakLabel ?elev ?sideLabel ?anthemLabel ?motto ?article WHERE {
        ?c wdt:P298 "${node.id}".
        OPTIONAL { ?c wdt:P571 ?inception }
        OPTIONAL { ?c wdt:P610 ?peak. OPTIONAL { ?peak wdt:P2044 ?elev } }
        OPTIONAL { ?c wdt:P1622 ?side }
        OPTIONAL { ?c wdt:P85 ?anthem }
        OPTIONAL { ?c wdt:P1451 ?motto FILTER(LANG(?motto) = "en") }
        OPTIONAL { ?article schema:about ?c; schema:isPartOf <https://en.wikipedia.org/> }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      } LIMIT 40`);
      const first = (k) => rows.map((r) => r[k]?.value).find(Boolean) || null;
      const years = rows.map((r) => r.inception?.value).filter(Boolean).sort();
      data = {
        inception: years.length ? yearOf(years[0]) : null,
        peak: first('peakLabel'), elev: first('elev'), side: first('sideLabel'),
        anthem: first('anthemLabel'), motto: first('motto'), article: first('article'),
      };
    } else {
      const isos = node.members.map((c) => `"${c.id}"`).join(' ');
      const rows = await sparql(`SELECT ?iso ?peakLabel ?elev WHERE {
        VALUES ?iso { ${isos} } ?c wdt:P298 ?iso; wdt:P610 ?peak. ?peak wdt:P2044 ?elev.
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }`);
      const top = rows.sort((a, b) => +b.elev.value - +a.elev.value)[0];
      data = top ? { peak: top.peakLabel.value, elev: top.elev.value, peakIn: top.iso.value } : {};
    }
    cacheSet(key, data);
  }
  const out = [];
  if (data.peak && data.elev) {
    const where = data.peakIn ? ` in ${esc(atlas.country(data.peakIn)?.name || data.peakIn)}` : '';
    out.push(fact('🏔', `Highest point: <b>${esc(data.peak)}</b>${where}, ${Math.round(+data.elev).toLocaleString('en-US')} m above sea level.`, 'Wikidata'));
  }
  if (data.side) out.push(fact('🚗', `Traffic drives on the <b>${esc(data.side)}</b>.`, 'Wikidata'));
  if (data.inception && !/^-?\d{1,2}$/.test(data.inception)) out.push(fact('📜', `Wikidata dates the country's founding to <b>${esc(data.inception)}</b>.`, 'Wikidata'));
  if (data.anthem && !/^Q\d+$/.test(data.anthem)) out.push(fact('🎵', `National anthem: <b>${esc(data.anthem)}</b>.`, 'Wikidata'));
  if (data.motto) out.push(fact('🪶', `Motto: <b>“${esc(data.motto)}”</b>`, 'Wikidata'));
  return { facts: out, article: data.article || null };
}

export async function wikipediaSummary(node, article) {
  let title = article ? decodeURIComponent(article.split('/wiki/')[1] || '') : node.kind === 'world' ? 'Earth' : node.name;
  if (node.kind === 'unit') {
    // Unit names repeat across countries (there are 30 Washington Counties), so search with the country.
    const q = `${node.name} ${node.parent.kind === 'unit' ? node.parent.name + ' ' : ''}${node.country.name}`;
    const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json&origin=*`).then((x) => x.json()).catch(() => null);
    const hit = r?.query?.search?.[0];
    if (!hit) return null;
    title = hit.title;
  }
  const key = 'jar.wp.v2.' + title;
  let data = cacheGet(key);
  if (!data) {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
    if (!res.ok) return null;
    const j = await res.json();
    if (j.type === 'disambiguation') return null;
    // First few sentences only: enough to set the scene, the link has the rest.
    const sentences = (j.extract || '').match(/[^.!?]+[.!?]+(\s|$)/g) || [j.extract || ''];
    let extract = '';
    for (const x of sentences) { if (extract && (extract + x).length > 340) break; extract += x; }
    data = { extract: extract.trim(), url: j.content_urls?.desktop?.page, title: j.title };
    cacheSet(key, data);
  }
  return data;
}
