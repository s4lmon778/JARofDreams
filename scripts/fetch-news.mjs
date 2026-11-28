// Builds public/news/desk.json from the RSS/Atom feeds in scripts/feeds.json.
// Runs in GitHub Actions before each Pages build (and every few hours on a
// schedule), so the browser never needs a CORS proxy. Feeds that fail are
// skipped and listed; one broken outlet never breaks the desk.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FEEDS = JSON.parse(fs.readFileSync(path.join(ROOT, 'feeds.json'), 'utf8'));
const OUT = path.join(ROOT, '..', 'public', 'news', 'desk.json');
const PER_FEED = 18;
const MAX_AGE_DAYS = 5;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const strip = (s) => decode(decode(s || '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (block, names) => {
  for (const n of names) {
    const m = block.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m) return m[1];
  }
  return '';
};
const atomLink = (block) => {
  const m = block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) || block.match(/<link[^>]*href=["']([^"']+)["']/i);
  return m ? m[1] : '';
};
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);

function parse(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks
    .map((b) => {
      const title = strip(tag(b, ['title']));
      const link = strip(tag(b, ['link'])) || atomLink(b) || strip(tag(b, ['guid']));
      const date = strip(tag(b, ['pubDate', 'published', 'updated', 'dc:date']));
      const summary = clip(strip(tag(b, ['description', 'summary', 'content:encoded', 'content'])), 220);
      const t = Date.parse(date);
      return { title, link, summary, t: Number.isFinite(t) ? t : null };
    })
    .filter((x) => x.title && /^https?:\/\//.test(x.link));
}

async function fetchFeed(f) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(f.url, {
      signal: ctrl.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; JARofDreamsNewsDesk/1.0)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const items = parse(await res.text());
    if (!items.length) throw new Error('no items');
    return items;
  } finally {
    clearTimeout(timer);
  }
}

const now = Date.now();
const results = await Promise.all(
  FEEDS.map(async (f) => {
    try {
      const items = (await fetchFeed(f)).filter((i) => !i.t || now - i.t < MAX_AGE_DAYS * 864e5).slice(0, PER_FEED);
      return { f, items, ok: true };
    } catch (err) {
      return { f, items: [], ok: false, error: String(err.message || err) };
    }
  }),
);

const sources = results.map(({ f, items, ok, error }) => ({
  id: f.id, name: f.name, region: f.region, country: f.country || null, ok, count: items.length, ...(error ? { error } : {}),
}));
const items = results.flatMap(({ f, items }) => items.map((i) => ({ ...i, s: f.id })));
items.sort((a, b) => (b.t || 0) - (a.t || 0));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), sources, items }));
const ok = sources.filter((s) => s.ok).length;
console.log(`news desk: ${ok}/${sources.length} feeds, ${items.length} items -> ${path.relative(process.cwd(), OUT)}`);
for (const s of sources.filter((s) => !s.ok)) console.log(`  skipped ${s.id}: ${s.error}`);
