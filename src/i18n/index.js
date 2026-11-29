// Interface languages, place names in the chosen language, and every place's own local name.
//  - Country names come from the browser's Intl.DisplayNames (CLDR), so they're right in any language.
//  - Region and subregion names come from the table below.
//  - Local names: countries from the mledoze dataset's native names; states/provinces from
//    Wikidata labels (by ISO 3166-2 code) in the country's own language.
import { UI, REGIONS } from './strings.js';
import { levelLabel } from '../services/admin.js';

export const LANGS = [
  { code: 'en', name: 'English' },
  { code: 'zh', name: '中文' },
  { code: 'es', name: 'Español' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'ar', name: 'العربية', rtl: true },
  { code: 'pt', name: 'Português' },
  { code: 'fr', name: 'Français' },
  { code: 'ru', name: 'Русский' },
  { code: 'ja', name: '日本語' },
  { code: 'de', name: 'Deutsch' },
];

// ISO 639-3 (dataset) → ISO 639-1 (browsers, Wikidata)
const L3 = {
  eng: 'en', zho: 'zh', cmn: 'zh', spa: 'es', hin: 'hi', ara: 'ar', por: 'pt', fra: 'fr', rus: 'ru', jpn: 'ja', deu: 'de',
  kor: 'ko', ita: 'it', nld: 'nl', tur: 'tr', pol: 'pl', ukr: 'uk', fas: 'fa', heb: 'he', ell: 'el', swe: 'sv', nor: 'no',
  nob: 'nb', nno: 'nn', dan: 'da', fin: 'fi', ces: 'cs', slk: 'sk', hun: 'hu', ron: 'ro', bul: 'bg', srp: 'sr', hrv: 'hr',
  bos: 'bs', slv: 'sl', mkd: 'mk', sqi: 'sq', lit: 'lt', lav: 'lv', est: 'et', kat: 'ka', hye: 'hy', aze: 'az', kaz: 'kk',
  uzb: 'uz', tuk: 'tk', kir: 'ky', tgk: 'tg', mon: 'mn', tha: 'th', vie: 'vi', khm: 'km', lao: 'lo', mya: 'my', msa: 'ms',
  ind: 'id', fil: 'tl', tgl: 'tl', ben: 'bn', urd: 'ur', nep: 'ne', sin: 'si', tam: 'ta', pus: 'ps', amh: 'am', swa: 'sw',
  som: 'so', hau: 'ha', yor: 'yo', zul: 'zu', afr: 'af', xho: 'xh', mlg: 'mg', kin: 'rw', run: 'rn', sna: 'sn', nya: 'ny',
  tir: 'ti', isl: 'is', gle: 'ga', cym: 'cy', mlt: 'mt', ltz: 'lb', cat: 'ca', eus: 'eu', glg: 'gl', bel: 'be', dzo: 'dz',
  div: 'dv', smo: 'sm', ton: 'to', fij: 'fj', mri: 'mi', hat: 'ht', que: 'qu', grn: 'gn', aym: 'ay', kur: 'ku', ckb: 'ckb',
  arm: 'hy', tet: 'tet', tpi: 'tpi', bis: 'bi', nau: 'na', mah: 'mh', pau: 'pau', gil: 'gil', tvl: 'tvl',
};
export const lang1 = (l3) => L3[l3] || null;

let current = 'en';
try {
  const saved = localStorage.getItem('jar.lang');
  const nav = (navigator.language || 'en').slice(0, 2);
  current = LANGS.some((l) => l.code === saved) ? saved : LANGS.some((l) => l.code === nav) ? nav : 'en';
} catch { /* ignore */ }
const listeners = new Set();
const regionNames = new Map();

export const getLang = () => current;
export const isRTL = () => !!LANGS.find((l) => l.code === current)?.rtl;
export function onLang(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function setLang(code) {
  if (!LANGS.some((l) => l.code === code) || code === current) return;
  current = code;
  try { localStorage.setItem('jar.lang', code); } catch { /* ignore */ }
  document.documentElement.lang = code;
  for (const fn of listeners) fn(code);
}
document.documentElement.lang = current;

/** Interface string, with {x}-style placeholders. Falls back to English. */
export function t(key, vars) {
  let s = UI[current]?.[key] ?? UI.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

/** An official level's name: the country's own term in English, or "first-level divisions (prefectures)" elsewhere. */
export function levelName(level) {
  if (!level) return '';
  if (current === 'en') return levelLabel(level);
  const generic = t('adm' + Math.min(3, level.adm));
  const own = levelLabel(level);
  return /-level divisions$/.test(own) ? generic : `${generic} (${own})`;
}

/** Localised number formatting for readouts. */
export const nf = (n, opts) => (n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(current, opts));

function displayNames() {
  if (!regionNames.has(current)) {
    try { regionNames.set(current, new Intl.DisplayNames([current], { type: 'region' })); } catch { regionNames.set(current, null); }
  }
  return regionNames.get(current);
}

/** A place's name in the interface language. */
export function placeName(node) {
  if (!node) return '';
  if (node.kind === 'world') return t('world');
  if (node.kind === 'region' || node.kind === 'subregion') return REGIONS[node.name]?.[current] || node.name;
  if (node.kind === 'country') {
    const code = node.meta?.cca2;
    if (current !== 'en' && code) {
      const n = displayNames()?.of(code);
      if (n && n !== code) return n;
    }
    return node.name;
  }
  if (node.kind === 'unit') return node.labels?.[current] || node.name;
  return node.name || '';
}

/** The country a node belongs to (for its local language). */
const countryOf = (node) => (node.kind === 'country' ? node : node.kind === 'unit' ? node.country : null);

/** The place's name in its own country's language, or null if that's the interface language already. */
export function nativeName(node) {
  const c = countryOf(node);
  if (!c) return null;
  const natives = c.meta?.natives || [];
  if (!natives.length) return null;
  // If the country speaks the interface language, no translation is needed.
  if (natives.some(([l]) => lang1(l) === current)) return null;
  const pick = natives.find(([l]) => l !== 'eng') || natives[0];
  const shown = placeName(node);
  let local = null;
  if (node.kind === 'country') local = pick[1];
  else local = node.labels?.[lang1(pick[0])] || null;
  return local && local !== shown ? local : null;
}

// ------------------------------------------------------------------ cities (Natural Earth places)
let citiesPromise = null;
/** World cities over ~200k people plus every capital, with names in many languages (lazy, ~160 KB). */
export function loadCities() {
  citiesPromise ||= fetch(`${import.meta.env.BASE_URL}places/cities.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  return citiesPromise;
}
/** A city's name in the interface language. */
export const cityName = (city) => city.l?.[current] || city.n;
/** A city's name in its own country's language, when that differs from what's shown. */
export function cityNative(city, country) {
  const natives = country?.meta?.natives || [];
  if (!natives.length || natives.some(([l]) => lang1(l) === current)) return null;
  const pick = natives.find(([l]) => l !== 'eng') || natives[0];
  const local = city.l?.[lang1(pick[0])];
  return local && local !== cityName(city) ? local : null;
}

/** "Japan · 日本" style: interface name plus local name when they differ. */
export function bothNames(node, sep = ' · ') {
  const n = nativeName(node);
  return n ? `${placeName(node)}${sep}${n}` : placeName(node);
}

// ------------------------------------------------------------------ Wikidata labels for official units
const labelCache = new Map();
const SPARQL = 'https://query.wikidata.org/sparql';

function sparql(q) {
  if (!labelCache.has(q)) {
    const accept = 'application/sparql-results+json';
    // Long queries (hundreds of names) go as a form POST; short ones stay cacheable GETs.
    const req = q.length > 1500
      ? fetch(SPARQL, { method: 'POST', headers: { accept, 'content-type': 'application/x-www-form-urlencoded' }, body: 'format=json&query=' + encodeURIComponent(q) })
      : fetch(`${SPARQL}?format=json&query=${encodeURIComponent(q)}`, { headers: { accept } });
    labelCache.set(q, req
      .then((r) => (r.ok ? r.json() : { results: { bindings: [] } }))
      .then((j) => j.results.bindings)
      .catch(() => []));
  }
  return labelCache.get(q);
}

// "Xinjiang Uyghur Autonomous Region" and "Xinjiang" should meet in the middle.
const GENERIC = /\b(province|provincia|municipality|autonomous|region|special|administrative|state|prefecture|county|district|oblast|krai|kray|republic|governorate|department|departement|territory|federal|capital|city|town|township|banner|league|of|the)\b/g;
const normName = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(GENERIC, '').replace(/[^a-z]/g, '');
// Boundary data often spells Chinese units in run-together pinyin with the unit type glued on
// ("Lechangxian", "Dongguanshi"); Wikidata says "Lechang", "Dongguan".
const PINYIN_SUFFIX = /(zizhixian|zizhiqi|zizhizhou|shixiaqu|diqu|linqu|tequ|kuangqu|xian|shi|qu|qi|meng|zhen|xiang)$/;

/** One-letter typos ("Wongyuan" vs "Wengyuan") still match on longer names. */
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a.length < 6) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Is the Wikidata item's point inside (or just outside) the unit? Rejects same-name places elsewhere. */
function fits(u, e) {
  if (!e.coord || !u?.centroid) return true;
  const [lng1, lat1] = u.centroid.map((d) => (d * Math.PI) / 180);
  const [lng2, lat2] = e.coord.map((d) => (d * Math.PI) / 180);
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h))) <= (u.angRadius || 0) + 25 / 6371;
}

/**
 * Best Wikidata entry for a unit name, most trustworthy first: the official name exactly (as
 * spelled, or minus a pinyin suffix), then an alternative name exactly (old names like "Panyu"
 * hang off the city that absorbed them, so they come second), then a shared prefix, then a
 * one-letter typo, preferring one that starts with the same letter.
 */
function matchByName(name, all, u) {
  const k = normName(name);
  if (!k) return null;
  const entries = u ? all.filter((e) => fits(u, e)) : all;
  const k2 = k.replace(PINYIN_SUFFIX, '');
  const keys = k2.length >= 2 && k2 !== k ? [k, k2] : [k];
  for (const key of keys) for (const e of entries) if (e.keys.has(key)) return e;
  for (const key of keys) for (const e of entries) if (e.alts.has(key)) return e;
  let best = null, bestLen = 0;
  for (const e of entries) {
    for (const ek of e.keys) {
      for (const key of keys) {
        if (ek.length >= 4 && (key.startsWith(ek) || ek.startsWith(key)) && ek.length > bestLen) { best = e; bestLen = ek.length; }
      }
    }
  }
  if (best) return best;
  let fallback = null;
  for (const e of entries) for (const ek of e.keys) for (const key of keys) {
    if (!near(key, ek)) continue;
    if (key[0] === ek[0]) return e;
    fallback ||= e;
  }
  return fallback;
}

/** Group SPARQL rows (?item ?l ?alt) into entries: labels by language, plus English keys for matching. */
function entriesFrom(rows) {
  const byItem = new Map();
  for (const b of rows) {
    const id = b.item.value.replace(/^.*\//, '');
    if (!byItem.has(id)) byItem.set(id, { qid: id, raw: [], keys: new Set(), alts: new Set() });
    const e = byItem.get(id);
    const lang = b.l['xml:lang'];
    const primary = b.alt.value === 'n';
    if (primary && !e.raw.some(([l, v]) => l === lang && v === b.l.value)) e.raw.push([lang, b.l.value]);
    // Boundary data spells names in English or in the local Latin script ("Niederbayern"), so
    // every Latin-script label is a key (others normalise to nothing and drop out).
    const k = normName(b.l.value);
    if (k) (primary ? e.keys : e.alts).add(k);
    const pt = b.c?.value.match(/Point\(([-\d.eE]+) ([-\d.eE]+)\)/);
    if (pt && !e.coord) e.coord = [+pt[1], +pt[2]];
  }
  return [...byItem.values()];
}

/**
 * Names for official units in the interface language and the country's own language, at any depth.
 *  - Top level: by ISO 3166-2 code when the boundary data has one, else by name against the
 *    country's ISO-coded subdivisions (China's data, for one, has no codes).
 *  - Deeper levels (prefectures, counties, ...): by name against what Wikidata lists as contained
 *    in the nearest ancestor we already matched (P150, one or two steps down).
 * Each matched unit remembers its Wikidata id so the level below it can be found the same way.
 */
export async function loadUnitLabels(units) {
  if (!units.length) return;
  const c = units[0].country;
  const local = (c.meta?.natives || []).map(([l]) => lang1(l)).filter(Boolean);
  const langs = [...new Set(['en', current, ...local])];
  const want = units.filter((u) => langs.some((l) => !(u.labels && l in u.labels)));
  if (!want.length) return;
  for (const u of want) {
    u.labels ||= {};
    if (u.osmNames) for (const l of langs) if (u.osmNames[l] && !u.labels[l]) u.labels[l] = u.osmNames[l];
    for (const l of langs) if (!(l in u.labels)) u.labels[l] = null;
  }
  // Ask for Simplified Chinese explicitly; plain "zh" labels on Wikidata are sometimes Traditional.
  const wikiLangs = langs.flatMap((l) => (l === 'zh' ? ['zh-hans', 'zh-cn', 'zh'] : [l]));
  const langList = wikiLangs.map((l) => `"${l}"`).join(',');
  const LABELS = `{ ?item rdfs:label ?l. FILTER(LANG(?l) IN (${langList})) BIND("n" AS ?alt) } UNION { ?item skos:altLabel ?l. FILTER(LANG(?l) = "en") BIND("a" AS ?alt) } OPTIONAL { ?item wdt:P625 ?c }`;
  const RANK = { 'zh-hans': 3, 'zh-cn': 2, zh: 1 };
  const setLabel = (u, lang, value) => {
    const base = lang.startsWith('zh') ? 'zh' : lang;
    const rank = RANK[lang] || 1;
    u.rank ||= {};
    if (!u.labels[base] || rank > (u.rank[base] || 0)) { u.labels[base] = value; u.rank[base] = rank; }
  };
  const apply = (u, e) => { u.qid = e.qid; for (const [lang, value] of e.raw) setLabel(u, lang, value); };
  const missing = (u) => !u.qid && !langs.slice(1).some((l) => u.labels[l]);

  const isoOk = (u) => u.iso && /^[A-Z]{2}-[A-Z0-9]{1,4}$/.test(u.iso);
  const withIso = want.filter(isoOk);
  if (withIso.length) {
    const rows = await sparql(`SELECT ?iso ?item ?l WHERE { VALUES ?iso { ${withIso.map((u) => `"${u.iso}"`).join(' ')} } ?item wdt:P300 ?iso; rdfs:label ?l. FILTER(LANG(?l) IN (${langList})) }`);
    const byIso = new Map(withIso.map((u) => [u.iso, u]));
    for (const b of rows) {
      const u = byIso.get(b.iso.value);
      if (u) { u.qid = b.item.value.replace(/^.*\//, ''); setLabel(u, b.l['xml:lang'], b.l.value); }
    }
  }

  // Top-level units without a usable code: match by name among the country's coded subdivisions.
  const top = want.filter((u) => u.adm === 1 && missing(u));
  const cca2 = c.meta?.cca2;
  if (top.length && cca2) {
    const entries = entriesFrom(await sparql(`SELECT ?item ?l ?alt ?c WHERE { ?item wdt:P300 ?iso. FILTER(STRSTARTS(?iso, "${cca2}-")) ${LABELS} }`));
    for (const u of top) { const e = matchByName(u.name, entries, u); if (e) apply(u, e); }
  }

  // Deeper units: group by nearest matched ancestor, then look among what it contains.
  // (Arriving by link skips the levels above, so resolve parents first if nobody has yet.)
  const parents = [...new Set(want.map((u) => u.parent).filter((p) => p?.kind === 'unit' && !p.labels))];
  if (parents.length) await Promise.all(parents.map((p) => loadUnitLabels([p])));
  const groups = new Map();
  for (const u of want) {
    if (u.adm === 1 || !missing(u)) continue;
    let a = u.parent, hops = 1;
    while (a && a.kind === 'unit' && !a.qid) { a = a.parent; hops++; }
    if (!a?.qid || hops > 2) continue;
    const key = a.qid + ':' + hops;
    if (!groups.has(key)) groups.set(key, { qid: a.qid, hops, units: [] });
    groups.get(key).units.push(u);
  }
  await Promise.all([...groups.values()].map(async ({ qid, hops, units: us }) => {
    // Official hierarchies don't always line up with the boundary data's levels, so look one
    // step deeper than the gap (a county can sit under a prefecture or straight under a province).
    const paths = [`wd:${qid} wdt:P150 ?item`, `wd:${qid} wdt:P150 ?m1 . ?m1 wdt:P150 ?item`];
    if (hops > 1) paths.push(`wd:${qid} wdt:P150 ?m1 . ?m1 wdt:P150 ?m2 . ?m2 wdt:P150 ?item`);
    const entries = entriesFrom(await sparql(`SELECT ?item ?l ?alt ?c WHERE { { ${paths.join(' } UNION { ')} } ${LABELS} }`));
    for (const u of us) { const e = matchByName(u.name, entries, u); if (e) apply(u, e); }
  }));

  // Whatever the hierarchy didn't reach (Wikidata's "contains" links are patchy in places):
  // look the names up directly within the country, and keep the candidate whose point lies
  // in the unit, preferring real settlements/divisions (those with a population) over rivers.
  const left = want.filter(missing);
  if (!left.length || !cca2) return;
  const tags = [...new Set(['en', ...local.filter((l) => l !== 'zh' && l !== 'ja' && l !== 'ko')])];
  // Pinning the country by id (not by code inside the query) keeps this to about a second.
  const cq = (await sparql(`SELECT ?c WHERE { ?c wdt:P297 "${cca2}" }`))[0]?.c.value.replace(/^.*\//, '');
  if (!cq) return;
  for (let i = 0; i < left.length; i += 60) {
    const chunk = left.slice(i, i + 60);
    const variants = new Map();
    for (const u of chunk) {
      const base = u.name.replace(/\s*\(.*\)$/, '').trim();
      const strip = base.replace(new RegExp(PINYIN_SUFFIX.source, 'i'), '');
      const names = new Set([base]);
      if (strip !== base && strip.length >= 2) {
        const cap = strip[0].toUpperCase() + strip.slice(1);
        for (const n of [cap, `${cap} County`, `${cap} District`]) names.add(n);
      }
      for (const n of names) (variants.get(n) || variants.set(n, []).get(n)).push(u);
    }
    const values = [...variants.keys()].flatMap((n) => tags.map((t) => `${JSON.stringify(n)}@${t}`)).join(' ');
    const rows = await sparql(`SELECT ?name ?item ?l ?c ?pop WHERE {
      VALUES ?name { ${values} } ?item rdfs:label ?name. ?item wdt:P17 wd:${cq}. ?item wdt:P625 ?c.
      OPTIONAL { ?item wdt:P1082 ?pop } ?item rdfs:label ?l. FILTER(LANG(?l) IN (${langList})) }`);
    const cand = new Map();
    for (const b of rows) {
      const id = b.item.value.replace(/^.*\//, '');
      if (!cand.has(id)) cand.set(id, { qid: id, raw: [], name: b.name.value, pop: !!b.pop });
      const e = cand.get(id);
      const pt = b.c.value.match(/Point\(([-\d.eE]+) ([-\d.eE]+)\)/);
      if (pt && !e.coord) e.coord = [+pt[1], +pt[2]];
      if (!e.raw.some(([l, v]) => l === b.l['xml:lang'] && v === b.l.value)) e.raw.push([b.l['xml:lang'], b.l.value]);
    }
    for (const u of chunk) {
      const mine = [...cand.values()].filter((e) => (variants.get(e.name) || []).includes(u) && e.coord && fits(u, e));
      const e = mine.find((x) => x.pop) || mine[0];
      if (e && missing(u)) apply(u, e);
    }
  }
}
