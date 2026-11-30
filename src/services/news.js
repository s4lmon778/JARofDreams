// Three independent news sources, so every place gets many outlets and voices:
//   1. GDELT DOC API — live, thousands of local outlets in their own languages. https://www.gdeltproject.org
//   2. The news desk — ~70 regional and national outlets via RSS, gathered by a
//      GitHub Action into news/desk.json (no browser CORS limits).
//   3. Wikipedia Current Events — live, editor-curated, each item cites its source.

const BASE = import.meta.env.BASE_URL;
const CACHE_MIN = 15;

function cached(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw);
    return Date.now() - at < CACHE_MIN * 60000 ? data : null;
  } catch {
    return null;
  }
}
function store(key, data) {
  try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* full */ }
}

// ------------------------------------------------------------------ matching
// Extra words that refer to a country in English headlines.
const ALIASES = {
  USA: ['U.S.', 'US', 'America', 'American', 'Americans', 'Washington', 'White House', 'Trump'],
  GBR: ['UK', 'U.K.', 'Britain', 'British', 'England', 'English', 'Scotland', 'Scottish', 'Wales', 'Welsh', 'Northern Ireland'],
  RUS: ['Kremlin', 'Moscow', 'Russian'],
  CHN: ['Beijing', 'Chinese', 'Xi Jinping'],
  COD: ['DR Congo', 'DRC', 'Congolese', 'Kinshasa'],
  KOR: ['Seoul', 'South Korean'],
  PRK: ['North Korean', 'Pyongyang', 'Kim Jong Un'],
  PSE: ['Gaza', 'West Bank', 'Palestinian', 'Palestinians'],
  ISR: ['Israeli', 'Israelis', 'IDF'],
  NLD: ['Dutch', 'Netherlands'],
  CZE: ['Czech'],
  TUR: ['Turkey', 'Turkish', 'Ankara'],
  ARE: ['UAE', 'Emirati', 'Dubai', 'Abu Dhabi'],
  CIV: ["Côte d'Ivoire", 'Ivorian'],
  MMR: ['Burma', 'Burmese'],
  NZL: ['Kiwi', 'Aotearoa'],
};

const RE_ESC = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const reCache = new Map();

/** A regex that finds a country by name, demonym, capital or common alias. */
export function countryRegex(c) {
  if (reCache.has(c.id)) return reCache.get(c.id);
  const m = c.meta;
  const words = [...new Set([c.name, m.official, m.demonym, m.capital, ...(ALIASES[c.id] || [])])].filter((w) => w && (w.length >= 3 || w === 'US' || w === 'UK'));
  // "US" and "UK" must stay upper-case and stand alone; everything else is case-insensitive.
  const loose = words.filter((w) => w !== 'US' && w !== 'UK').map(RE_ESC);
  const strict = words.filter((w) => w === 'US' || w === 'UK');
  const L = loose.length ? new RegExp(`(?:^|[^\\p{L}])(?:${loose.join('|')})(?![\\p{L}])`, 'iu') : null;
  const S = strict.length ? new RegExp(`\\b(?:${strict.join('|')})\\b`) : null;
  const re = { test: (text) => (L ? L.test(text) : false) || (S ? S.test(text) : false) };
  reCache.set(c.id, re);
  return re;
}

const membersOf = (node, atlas) => (node.kind === 'country' ? [node] : node.kind === 'world' ? atlas.countries : node.members);

// ------------------------------------------------------------------ desk (RSS)
let deskPromise = null;
let desk = null;
export function loadDesk() {
  deskPromise ||= fetch(`${BASE}news/desk.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d) return null;
      const src = new Map(d.sources.map((s) => [s.id, s]));
      d.items = d.items.map((i) => ({ ...i, src: src.get(i.s) }));
      desk = d;
      return d;
    })
    .catch(() => null);
  return deskPromise;
}
export const deskInfo = () => desk && { updated: desk.updated, outlets: desk.sources.filter((s) => s.ok).length };

/** A regex for an official unit (a state, a county...) by its name. */
export function unitRegex(u) {
  const name = u.name.replace(/\s+(County|Province|Region|District|State|Prefecture|Department|Oblast)$/i, '');
  return new RegExp(`(?:^|[^\\p{L}])${RE_ESC(name)}(?![\\p{L}])`, 'iu');
}

/** Desk stories about a place: its own outlets, its region's outlets that mention it, and anyone else who does. */
export function deskFor(node, atlas) {
  if (!desk) return [];
  if (node.kind === 'unit') {
    const re = unitRegex(node);
    // A searched town's name is often also a surname or a word ("Lyon", "Reading"): keep a story
    // only if it comes from that country's outlets or also names the country.
    const home = node.place ? countryRegex(node.country) : null;
    return desk.items
      .filter((i) => re.test(i.title + ' ' + i.summary) && (!home || i.src.country === node.country.id || home.test(i.title + ' ' + i.summary)))
      .map((i) => ({ kind: 'desk', title: i.title, link: i.link, summary: i.summary, t: i.t, source: i.src.name, where: i.src.country || i.src.region }));
  }
  const members = membersOf(node, atlas);
  const ids = new Set(members.map((c) => c.id));
  const regions = new Set(members.map((c) => c.region));
  const res = members.length <= 30 ? members.map(countryRegex) : null;
  const mentions = (i) => res && res.some((r) => r.test(i.title + ' ' + i.summary));
  const out = [];
  for (const i of desk.items) {
    const s = i.src;
    let hit = false;
    if (node.kind === 'world') hit = true;
    else if (s.country && ids.has(s.country)) hit = true;
    else if (node.kind === 'region' && s.region === node.name && !s.country) hit = true;
    else hit = mentions(i);
    if (hit) out.push({ kind: 'desk', title: i.title, link: i.link, summary: i.summary, t: i.t, source: s.name, where: s.country || s.region });
  }
  if (node.kind !== 'world' && !out.length && regions.size === 1) {
    // Nothing names the place directly: fall back to its region's own desks.
    const r = [...regions][0];
    for (const i of desk.items) if (i.src.region === r && !i.src.country) out.push({ kind: 'desk', title: i.title, link: i.link, summary: i.summary, t: i.t, source: i.src.name, where: r, fallback: true });
  }
  return out;
}

/** The newest desk headline that mentions a country (for satellite landings). */
export function headlineFor(c) {
  if (!desk) return null;
  const re = countryRegex(c);
  return desk.items.find((i) => (i.src.country === c.id) || re.test(i.title)) || null;
}

// ------------------------------------------------------------------ GDELT
const GDELT = 'https://api.gdeltproject.org/api/v2/doc/doc';
const GDELT_NAMES = {
  CZE: 'czechrepublic', TUR: 'turkey', MMR: 'burma', COD: 'democraticrepublicofthecongo', COG: 'republicofthecongo',
  CIV: 'ivorycoast', MKD: 'macedonia', SWZ: 'swaziland', CPV: 'capeverde', TLS: 'easttimor', SOL: 'somalia',
  CYN: 'cyprus', PSE: 'westbank', BIH: 'bosniaandherzegovina', GMB: 'thegambia', BHS: 'thebahamas', VAT: 'vaticancity',
};
const gdeltName = (c) => GDELT_NAMES[c.id] || c.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// GDELT allows one request every 5 seconds per visitor: queue them.
let gdeltChain = Promise.resolve();
let gdeltLast = 0;
function gdeltFetch(url) {
  // A 429 from GDELT carries no CORS header, so the browser reports it as a
  // network error. Treat any failure as "busy" and back off before retrying.
  const once = async () => {
    const wait = gdeltLast + 5600 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    gdeltLast = Date.now();
    let res;
    try { res = await fetch(url); } catch { throw new Error('busy'); }
    const text = await res.text();
    if (res.status === 429 || text.startsWith('Please limit')) throw new Error('busy');
    if (!res.ok || text.trim()[0] !== '{') throw new Error('GDELT ' + res.status);
    return JSON.parse(text);
  };
  const run = async () => {
    for (const backoff of [0, 4000, 9000, 15000]) {
      if (backoff) await new Promise((r) => setTimeout(r, backoff));
      try { return await once(); } catch (err) { if (err.message !== 'busy') throw err; }
    }
    throw new Error('GDELT is busy, try again in a minute');
  };
  const p = gdeltChain.then(run, run);
  gdeltChain = p.catch(() => {});
  return p;
}

const tidy = (s) => s.replace(/\s+([.,:;!?%)’'])/g, '$1').replace(/([(‘])\s+/g, '$1').replace(/\s+-\s+/g, ' – ').replace(/\s{2,}/g, ' ').trim();
const gdeltTime = (s) => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s || '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
};

/** Live local press for a place: outlets based there, newest first. */
export async function gdeltFor(node, atlas, { english = false } = {}) {
  if (node.kind === 'unit') return gdeltQuery(`"${node.name.replace(/"/g, '')}" sourcecountry:${gdeltName(node.country)}${english ? ' sourcelang:english' : ''}`);
  const pop = (c) => c.live?.pop ?? c.meta.population ?? 0;
  const members = membersOf(node, atlas).slice().sort((a, b) => pop(b) - pop(a)).slice(0, node.kind === 'country' ? 1 : 7);
  const terms = members.map((c) => 'sourcecountry:' + gdeltName(c));
  let query = terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0];
  if (english) query += ' sourcelang:english';
  return gdeltQuery(query);
}

async function gdeltQuery(query) {
  const key = 'jar.gdelt.' + query;
  const hit = cached(key);
  if (hit) return hit;
  const url = `${GDELT}?query=${encodeURIComponent(query)}&mode=artlist&maxrecords=60&format=json&sort=datedesc&timespan=3d`;
  const json = await gdeltFetch(url);
  const seen = new Set();
  const out = (json.articles || [])
    .map((a) => ({
      kind: 'gdelt', title: tidy(a.title || ''), link: a.url, t: gdeltTime(a.seendate), source: a.domain,
      where: a.sourcecountry, lang: a.language, image: a.socialimage || '',
    }))
    .filter((a) => {
      const k = a.title.toLowerCase().slice(0, 60);
      if (!a.title || a.title.length < 18 || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  store(key, out);
  return out;
}

// ------------------------------------------------------------------ Wikipedia Current Events
const WP = 'https://en.wikipedia.org/w/api.php';

async function currentEventsDay(date) {
  const name = `${date.getUTCFullYear()}_${date.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })}_${date.getUTCDate()}`;
  const key = 'jar.wpce.' + name;
  const hit = cached(key);
  if (hit) return hit;
  const url = `${WP}?action=parse&page=${encodeURIComponent('Portal:Current_events/' + name)}&prop=text&format=json&formatversion=2&origin=*`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.parse) { store(key, []); return []; }
  const doc = new DOMParser().parseFromString(json.parse.text, 'text/html');
  const out = [];
  for (const li of doc.querySelectorAll('li')) {
    if (li.querySelector('ul')) continue; // only leaf items are events
    const ext = li.querySelector('a.external');
    const text = li.textContent.replace(/\s+/g, ' ').trim();
    if (text.length < 40) continue;
    const parents = [];
    for (let p = li.parentElement; p; p = p.parentElement) {
      if (p.tagName === 'LI') parents.push(p.firstChild?.textContent || p.querySelector('a')?.textContent || '');
    }
    const outlet = text.match(/\(([^()]+)\)\s*$/)?.[1] || 'Wikipedia';
    out.push({
      kind: 'wiki', title: text.replace(/\s*\([^()]+\)\s*$/, ''), link: ext?.href || `https://en.wikipedia.org/wiki/Portal:Current_events/${name}`,
      t: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12), source: outlet, topic: parents.reverse().join(' › '),
    });
  }
  store(key, out);
  return out;
}

/** Editor-curated events from the last three days that concern a place. */
export async function wikiFor(node, atlas) {
  const days = [0, 1, 2].map((d) => new Date(Date.now() - d * 864e5));
  const all = (await Promise.all(days.map((d) => currentEventsDay(d).catch(() => [])))).flat();
  if (node.kind === 'world') return all;
  if (node.kind === 'unit') {
    const re = unitRegex(node);
    const home = node.place ? countryRegex(node.country) : null;
    return all.filter((e) => re.test(e.title + ' ' + e.topic) && (!home || home.test(e.title + ' ' + e.topic)));
  }
  const members = membersOf(node, atlas);
  const res = members.map(countryRegex);
  return all.filter((e) => res.some((r) => r.test(e.title + ' ' + e.topic)));
}
