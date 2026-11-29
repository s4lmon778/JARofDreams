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

/** "Japan · 日本" style: interface name plus local name when they differ. */
export function bothNames(node, sep = ' · ') {
  const n = nativeName(node);
  return n ? `${placeName(node)}${sep}${n}` : placeName(node);
}

// ------------------------------------------------------------------ Wikidata labels for official units
const labelCache = new Map();
const SPARQL = 'https://query.wikidata.org/sparql?format=json&query=';

function sparql(q) {
  if (!labelCache.has(q)) {
    labelCache.set(q, fetch(SPARQL + encodeURIComponent(q), { headers: { accept: 'application/sparql-results+json' } })
      .then((r) => (r.ok ? r.json() : { results: { bindings: [] } }))
      .then((j) => j.results.bindings)
      .catch(() => []));
  }
  return labelCache.get(q);
}

// "Xinjiang Uyghur Autonomous Region" and "Xinjiang" should meet in the middle.
const GENERIC = /\b(province|provincia|municipality|autonomous|region|special|administrative|state|prefecture|county|district|oblast|krai|kray|republic|governorate|department|departement|territory|federal|capital|city|of|the)\b/g;
const normName = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(GENERIC, '').replace(/[^a-z]/g, '');

/** Best Wikidata entry for a unit name: exact key first, then the longest shared prefix (min 4 letters). */
function matchByName(name, entries) {
  const k = normName(name);
  if (!k) return null;
  let best = null, bestLen = 0;
  for (const e of entries) {
    for (const ek of e.keys) {
      if (ek === k) return e;
      if (ek.length >= 4 && (k.startsWith(ek) || ek.startsWith(k)) && ek.length > bestLen) { best = e; bestLen = ek.length; }
    }
  }
  return best;
}

/**
 * Names for official units in the interface language and the country's own language.
 * Matched by ISO 3166-2 code when the boundary data has one; otherwise (China's data, for
 * one, has none) by name against the country's ISO-coded subdivisions on Wikidata.
 */
export async function loadUnitLabels(units) {
  if (!units.length) return;
  const c = units[0].country;
  const local = (c.meta?.natives || []).map(([l]) => lang1(l)).filter(Boolean);
  const langs = [...new Set(['en', current, ...local])];
  const want = units.filter((u) => langs.some((l) => !(u.labels && l in u.labels)));
  if (!want.length) return;
  for (const u of want) { u.labels ||= {}; for (const l of langs) if (!(l in u.labels)) u.labels[l] = null; }
  // Ask for Simplified Chinese explicitly; plain "zh" labels on Wikidata are sometimes Traditional.
  const wikiLangs = langs.flatMap((l) => (l === 'zh' ? ['zh-hans', 'zh-cn', 'zh'] : [l]));
  const langList = wikiLangs.map((l) => `"${l}"`).join(',');
  const RANK = { 'zh-hans': 3, 'zh-cn': 2, zh: 1 };
  const setLabel = (u, lang, value) => {
    const base = lang.startsWith('zh') ? 'zh' : lang;
    const rank = RANK[lang] || 1;
    u.rank ||= {};
    if (!u.labels[base] || rank > (u.rank[base] || 0)) { u.labels[base] = value; u.rank[base] = rank; }
  };

  const isoOk = (u) => u.iso && /^[A-Z]{2}-[A-Z0-9]{1,4}$/.test(u.iso);
  const withIso = want.filter(isoOk);
  if (withIso.length) {
    const rows = await sparql(`SELECT ?iso ?l WHERE { VALUES ?iso { ${withIso.map((u) => `"${u.iso}"`).join(' ')} } ?item wdt:P300 ?iso; rdfs:label ?l. FILTER(LANG(?l) IN (${langList})) }`);
    const byIso = new Map(withIso.map((u) => [u.iso, u]));
    for (const b of rows) { const u = byIso.get(b.iso.value); if (u) setLabel(u, b.l['xml:lang'], b.l.value); }
  }

  // Top-level units without a usable code (or that the code didn't resolve): match by name.
  const rest = want.filter((u) => u.adm === 1 && !langs.slice(1).some((l) => u.labels[l]));
  const cca2 = c.meta?.cca2;
  if (!rest.length || !cca2) return;
  const rows = await sparql(`SELECT ?iso ?l ?alt WHERE { ?item wdt:P300 ?iso. FILTER(STRSTARTS(?iso, "${cca2}-"))
    { ?item rdfs:label ?l. FILTER(LANG(?l) IN (${langList})) BIND("n" AS ?alt) } UNION { ?item skos:altLabel ?l. FILTER(LANG(?l) = "en") BIND("a" AS ?alt) } }`);
  const byCode = new Map();
  for (const b of rows) {
    const iso = b.iso.value;
    if (!byCode.has(iso)) byCode.set(iso, { labels: {}, keys: new Set() });
    const e = byCode.get(iso);
    const lang = b.l['xml:lang'];
    if (b.alt.value === 'n') (e.raw ||= []).push([lang, b.l.value]);
    if (lang === 'en') e.keys.add(normName(b.l.value));
  }
  const entries = [...byCode.values()];
  for (const u of rest) {
    const e = matchByName(u.name, entries);
    if (e) for (const [lang, value] of e.raw || []) setLabel(u, lang, value);
  }
}
