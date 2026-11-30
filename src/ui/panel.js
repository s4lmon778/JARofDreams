import { population } from '../data/geo.js';
import { loadForecast, describe } from '../services/weather.js';
import { tempColor } from '../globe/weatherLayer.js';
import { renderJar, jarCount } from './jar.js';
import { esc, compact, km2, money, deg, flagUrl, timeAgo } from './format.js';
import { deskFor, gdeltFor, wikiFor, loadDesk, deskInfo } from '../services/news.js';
import { computedFacts, wikidataFacts, wikipediaSummary } from '../services/facts.js';
import { account, uid } from '../services/account.js';
import { nextLevel, levelLabel, unitLabel } from '../services/admin.js';
import { t, placeName, nativeName, levelName } from '../i18n/index.js';

const TABS = [['overview', 'tabOverview'], ['weather', 'weather'], ['news', 'news'], ['facts', 'facts'], ['jar', 'tabJar']];
const NEWS_KIND = { gdelt: 'Local press', desk: 'News desk', wiki: 'Wikipedia' };

const KIND = { world: 'kindPlanet', region: 'kindRegion', subregion: 'kindSubregion', country: 'kindCountry', pieces: 'kindPieces' };

const tempChip = (t) => (Number.isFinite(t) ? `<span class="tchip" style="--t:#${tempColor(t).getHexString()}">${deg(t)}</span>` : '');

export class Panel {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.tab = 'overview';
    this.node = null;
    this.level = null;
    this.newsFilter = 'all';
    this.english = false;
    this.news = new Map();
    this.place = null; // a searched city or town inside the country: weather and news are for it
    el.addEventListener('click', (e) => this.onClick(e));
  }

  show(node, level) {
    this.place = null;
    this.node = node;
    this.level = level;
    this.el.hidden = false;
    requestAnimationFrame(() => this.el.classList.add('open'));
    this.render();
  }

  hide() {
    this.el.classList.remove('open');
    this.node = null;
    setTimeout(() => { if (!this.node) this.el.hidden = true; }, 320);
  }

  /** Re-render when data changes, but never while the user types in the jar. */
  refresh() {
    if (!this.node) return;
    // Never yank the page out from under someone typing in the jar or reading a list.
    if (this.tab === 'jar' || this.tab === 'news' || this.tab === 'facts') { this.updateTabs(); return; }
    this.render();
  }

  render() {
    const n = this.node;
    const level = this.level;
    const kicker = n.kind === 'unit'
      ? `${esc(unitLabel(n.level))} · ${esc(n.parent.name)}`
      : n.kind === 'country' && level === 'parts' ? `${t('kindCountry')} · ${esc(levelName(n.childLevel))}`
      : n.kind === 'country'
      ? `${t(KIND[level])} · ${esc(placeName(this.app.atlas.subregionOf(n) || { kind: 'x', name: n.subregion }))}`
      : n.kind === 'subregion' ? `${t('kindSubregion')} · ${esc(placeName(n.parent))}` : t(KIND[n.kind]);
    const flag = n.kind === 'country' && n.meta.cca2 ? `<img class="flag" src="${flagUrl(n.meta.cca2, 80)}" alt="" width="40" height="27" loading="lazy" />` : '';
    this.el.innerHTML = `
      <header class="p-head">
        <div>
          <div class="kicker">${kicker}</div>
          <h2>${flag}<span>${esc(placeName(n))}</span></h2>
          ${nativeName(n) ? `<div class="sub nat-line" title="${t('localName')}"><span class="nat-k">${t('localName')}</span> ${esc(nativeName(n))}</div>` : n.kind === 'country' && n.meta.official && n.meta.official !== n.name ? `<div class="sub">${esc(n.meta.official)}</div>` : ''}
        </div>
        <button class="icon close" data-act="close" aria-label="${t('close')}">×</button>
      </header>
      ${this.place ? `<div class="p-place"><span class="pin-dot"></span><span><b>${esc(this.place.name)}</b> <span class="muted">${(this.tab === 'weather' || this.tab === 'news') ? 'weather and news are for this place' : 'searched place'}</span></span><button class="chip" data-act="unplace">All of ${esc(placeName(n))}</button></div>` : ''}
      <nav class="tabs" role="tablist">
        ${TABS.map(([tb, label]) => `<button role="tab" class="tab ${this.tab === tb ? 'on' : ''}" data-tab="${tb}">${t(label)}${tb === 'jar' ? `<span class="badge" data-badge>${jarCount(n.key) || ''}</span>` : ''}</button>`).join('')}
      </nav>
      <div class="p-body" data-body></div>`;
    const body = this.el.querySelector('[data-body]');
    if (this.tab === 'overview') body.innerHTML = this.overview(n, level);
    else if (this.tab === 'weather') this.weather(body, n);
    else if (this.tab === 'news') this.newsTab(body, n);
    else if (this.tab === 'facts') this.factsTab(body, n);
    else renderJar(body, n, { onChange: () => { this.updateTabs(); this.app.refreshPins(); } });
  }

  updateTabs() {
    const b = this.el.querySelector('[data-badge]');
    if (b && this.node) b.textContent = jarCount(this.node.key) || '';
  }

  readout(label, value, note = '') {
    return `<div class="ro"><div class="ro-l">${label}</div><div class="ro-v">${value}</div>${note ? `<div class="ro-n">${note}</div>` : ''}</div>`;
  }

  /** Official children of a country or unit, biggest first, with their share of the parent. */
  partsList(n) {
    const kids = (n.children || []).slice().sort((a, b) => b.area - a.area);
    const max = kids[0]?.area || 1;
    const lvl = n.childLevel;
    return `
      <h4>${kids.length} ${esc(levelName(lvl))} <span class="muted">${t('officialTap')}</span></h4>
      <div class="rows">${kids.map((u) => `
        <button class="row" data-go="${esc(u.key)}">
          <span class="row-n">${esc(placeName(u))}${nativeName(u) ? ` <span class="muted">${esc(nativeName(u))}</span>` : ''}</span>
          <span class="bar-t"><i style="width:${((u.area / max) * 100).toFixed(1)}%"></i></span>
          <span class="row-v">${km2(u.area)}</span>
        </button>`).join('')}</div>
      <p class="src">${lvl?.local === 'osm' ? 'Boundaries: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (ODbL)'
        : lvl?.local === 'tiger' ? 'Boundaries: <a href="https://tigerweb.geo.census.gov" target="_blank" rel="noopener">US Census Bureau TIGERweb</a>'
        : `Boundaries: <a href="https://www.geoboundaries.org" target="_blank" rel="noopener">geoBoundaries</a>${lvl?.source ? ` · ${esc(lvl.source)}` : ''}${lvl?.year ? ` · ${esc(lvl.year)}` : ''} (CC BY 4.0)`}</p>`;
  }

  unitOverview(u, level) {
    const sibs = u.parent.children || [];
    const rank = sibs.slice().sort((a, b) => b.area - a.area).indexOf(u) + 1;
    const countryArea = u.country.meta.area || u.country.area;
    const parentArea = u.parent.kind === 'country' ? countryArea : u.parent.area;
    const lines = [`<div class="grid">
      ${this.readout(t('type'), esc(unitLabel(u.level)), `ADM${u.adm}`)}
      ${this.readout(t('area'), km2(u.area), rank ? `#${rank} / ${sibs.length} · ${esc(placeName(u.parent))}` : '')}
      ${this.readout(t('shareOf', { x: esc(placeName(u.parent)) }), ((u.area / parentArea) * 100).toFixed(u.area / parentArea < 0.01 ? 2 : 1) + '%')}
      ${this.readout(t('centre'), `${Math.abs(u.centroid[1]).toFixed(2)}°${u.centroid[1] >= 0 ? 'N' : 'S'}`, `${Math.abs(u.centroid[0]).toFixed(2)}°${u.centroid[0] >= 0 ? 'E' : 'W'}${u.iso ? ' · ' + esc(u.iso) : ''}`)}
    </div>`];
    if (level === 'parts') lines.push(this.partsList(u));
    lines.push(`<div class="actions">
      ${level === 'parts' ? '' : `<button class="btn accent" data-act="break" data-break>${t('breakDown')}</button>`}
      <button class="btn ghost" data-act="up">${t('upTo', { x: esc(placeName(u.parent)) })}</button>
    </div>`);
    // Name the next level on the button once we know it (states → counties → ...).
    if (level !== 'parts') nextLevel(u).then((l) => {
      const b = this.el.querySelector('[data-break]');
      if (!b || this.node !== u) return;
      if (l) b.textContent = t('breakInto', { x: levelName(l) });
      else { b.textContent = t('noFiner'); b.disabled = true; }
    });
    return lines.join('');
  }

  overview(n, level) {
    const app = this.app;
    if (n.kind === 'unit') return this.unitOverview(n, level);
    if (n.kind === 'country' && level === 'parts') {
      return `${this.partsList(n)}<div class="actions"><button class="btn" data-act="assemble">${t('reassemble')}</button><button class="btn ghost" data-act="up">${t('backTo', { x: esc(placeName(n)) })}</button></div>`;
    }
    if (n.kind === 'country') {
      const m = n.meta;
      const L = n.live || {};
      const w = app.weatherFor(n);
      const pop = L.pop ?? m.population;
      const lands = n.lands;
      const lines = [
        `<div class="grid">`,
        this.readout(t('capital'), esc(m.capital || '—'), w ? `${tempChip(w.temp)} ${describe(w.code)[1]} ${t('nowW')}` : ''),
        this.readout(t('population'), compact(pop, 2), L.popYear ? `<span class="live">World Bank ${L.popYear}</span>` : m.popYear ? `snapshot ${m.popYear}` : ''),
        this.readout(t('gdp'), money(L.gdpPc), L.gdpPcYear ? `<span class="live">World Bank ${L.gdpPcYear}</span>` : ''),
        this.readout(t('life'), L.lifeExp ? L.lifeExp.toFixed(1) + ' ' + t('yrs') : '—', L.urban ? t('liveInCities', { p: L.urban.toFixed(0) }) : ''),
        this.readout(t('areaGlobe'), km2(n.area), m.area ? t('officialArea', { x: km2(m.area) }) : ''),
        this.readout(t('lands'), `${lands.length}`, lands.length > 1 ? t('mainlandIslands') : t('oneLandmass')),
        `</div>`,
        m.languages?.length ? `<div class="kv"><span>${t('languages')}</span>${esc(m.languages.join(', '))}</div>` : '',
        m.currencies?.length ? `<div class="kv"><span>${t('currency')}</span>${esc(m.currencies.join(', '))}</div>` : '',
      ];
      if (level === 'pieces') {
        const tiles = app.globe.views.get(n.key).ensureTiles();
        const big = tiles.reduce((a, t) => Math.max(a, t.shape.area), 0);
        lines.push(`<h4>Pieces</h4><div class="grid">
          ${this.readout('Pieces', tiles.length)}
          ${this.readout('Average piece', km2(n.area / Math.max(1, tiles.length)))}
          ${this.readout('Largest piece', km2(big))}
          ${this.readout('Cut on', 'lat / lng grid')}
        </div>`);
      } else if (lands.length > 1) {
        lines.push(`<h4>${t('lands')}</h4><div class="bars">${lands.slice(0, 6).map((l, i) => `
          <div class="bar"><span class="bar-l">${i === 0 ? t('mainland') : t('landN', { n: i + 1 })}</span>
          <span class="bar-t"><i style="width:${Math.max(2, (l.area / n.area) * 100).toFixed(1)}%"></i></span>
          <span class="bar-v">${((l.area / n.area) * 100).toFixed(l.area / n.area < 0.01 ? 2 : 1)}%</span></div>`).join('')}</div>`);
      }
      if (level !== 'pieces') nextLevel(n).then((l) => {
        const b = this.el.querySelector('[data-break]');
        if (b && this.node === n) b.textContent = l ? t('breakInto', { x: levelName(l) }) : t('breakGrid');
      });
      lines.push(`<div class="actions">
        ${level === 'pieces'
          ? `<button class="btn" data-act="assemble">${t('reassemble')}</button>`
          : `<button class="btn accent" data-act="break" data-break>${t('breakOfficial')}</button>`}
        <button class="btn ghost" data-act="up">${t('upTo', { x: esc(placeName(this.app.atlas.subregionOf(n) || { kind: 'x', name: n.subregion })) })}</button>
      </div>`);
      return lines.join('');
    }

    const pop = population(n);
    const rows = n.kind === 'subregion' ? n.members : n.children;
    const vals = rows.map((r) => population(r) || 0);
    const max = Math.max(1, ...vals);
    const sorted = rows.map((r, i) => [r, vals[i]]).sort((a, b) => b[1] - a[1]);
    return `
      <div class="grid">
        ${this.readout(t('countries'), n.members.length)}
        ${this.readout(t('people'), compact(pop, 2), app.liveReady ? '<span class="live">World Bank</span>' : '')}
        ${this.readout(t('landArea'), km2(n.area))}
        ${this.readout(t(n.kind === 'subregion' ? 'region' : n.kind === 'world' ? 'regions' : 'subregions'), n.kind === 'subregion' ? esc(placeName(n.parent)) : n.children.length)}
      </div>
      <h4>${t(n.kind === 'subregion' ? 'countries' : n.kind === 'world' ? 'regions' : 'subregions')} <span class="muted">${t('byPop')}</span></h4>
      <div class="rows">${sorted.map(([r, v]) => {
        const w = r.kind === 'country' ? app.weatherFor(r) : null;
        return `<button class="row" data-go="${esc(r.key)}">
          <span class="row-n">${r.kind === 'country' ? `<span class="em">${r.meta.flag || '·'}</span>` : ''}${esc(placeName(r))}${nativeName(r) ? ` <span class="muted">${esc(nativeName(r))}</span>` : ''}</span>
          <span class="bar-t"><i style="width:${((v / max) * 100).toFixed(1)}%"></i></span>
          <span class="row-v">${compact(population(r))}</span>${w ? tempChip(w.temp) : r.kind !== 'country' ? `<span class="row-c">${r.members.length}</span>` : ''}
        </button>`;
      }).join('')}</div>
      ${n.kind !== 'world' ? `<div class="actions"><button class="btn ghost" data-act="up">${t('upLevel')}</button></div>` : ''}`;
  }

  async weather(body, n) {
    const app = this.app;
    if (n.kind !== 'country' && n.kind !== 'unit') {
      const list = n.members.map((c) => [c, app.weatherFor(c)]).filter(([, w]) => w && Number.isFinite(w.temp)).sort((a, b) => b[1].temp - a[1].temp);
      if (!list.length) { body.innerHTML = `<p class="muted">${app.weatherError ? 'Weather could not be loaded.' : 'Loading live weather…'}</p>`; return; }
      body.innerHTML = `
        <p class="muted">Right now in each capital · Open-Meteo</p>
        <div class="rows">${list.map(([c, w]) => `
          <button class="row" data-go="${esc(c.key)}">
            <span class="row-n"><span class="em">${describe(w.code)[1]}</span>${esc(c.meta.capital || c.name)} <span class="muted">${esc(c.name)}</span></span>
            <span class="row-v">${Math.round(w.wind ?? 0)} km/h</span>${tempChip(w.temp)}
          </button>`).join('')}</div>`;
      return;
    }
    const P = this.place;
    const isUnit = n.kind === 'unit';
    const ll = P ? [P.lat, P.lon] : isUnit ? [n.centroid[1], n.centroid[0]] : n.meta.capLatLng || n.meta.latlng || [n.centroid[1], n.centroid[0]];
    const where = P ? P.name : isUnit ? n.name : n.meta.capital || n.name;
    body.innerHTML = `<p class="muted">Loading forecast for ${esc(where)}…</p>`;
    try {
      const f = await loadForecast(ll[0], ll[1], isUnit ? n.country.id : n.id);
      if (this.node !== n || this.tab !== 'weather') return;
      const c = f.current;
      const [label, icon] = describe(c.weather_code);
      const days = f.daily.time.map((t, i) => ({
        t, code: f.daily.weather_code[i], hi: f.daily.temperature_2m_max[i], lo: f.daily.temperature_2m_min[i], p: f.daily.precipitation_probability_max?.[i],
      }));
      const lo = Math.min(...days.map((d) => d.lo)), hi = Math.max(...days.map((d) => d.hi));
      const span = Math.max(1, hi - lo);
      body.innerHTML = `
        <div class="wx-now">
          <div class="wx-icon">${icon}</div>
          <div><div class="wx-temp">${deg(c.temperature_2m)}</div><div class="wx-label">${esc(label)} in ${esc(f.snapshot && (isUnit || P) ? (isUnit ? n.country : n).meta.capital || (isUnit ? n.country : n).name : where)}${isUnit && !P && !f.snapshot ? ' (centre)' : ''}</div></div>
        </div>
        <div class="grid">
          ${this.readout(t('feels'), deg(c.apparent_temperature))}
          ${this.readout(t('wind'), Math.round(c.wind_speed_10m) + ' km/h')}
          ${this.readout(t('humidity'), Math.round(c.relative_humidity_2m) + '%')}
          ${this.readout(t('localTime'), esc((c.time || '').slice(11, 16)), esc(f.timezone_abbreviation || ''))}
        </div>
        <h4>${t('nextDays')}</h4>
        <div class="wx-days">${days.map((d) => `
          <div class="wx-day">
            <span class="wx-d">${new Date(d.t + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' })}</span>
            <span class="em">${describe(d.code)[1]}</span>
            <span class="wx-range"><i style="left:${(((d.lo - lo) / span) * 100).toFixed(1)}%;right:${(((hi - d.hi) / span) * 100).toFixed(1)}%"></i></span>
            <span class="wx-hl">${deg(d.lo)} / ${deg(d.hi)}</span>
            <span class="muted">${d.p != null ? d.p + '%' : ''}</span>
          </div>`).join('')}</div>
        <p class="src">${f.snapshot ? `Open-Meteo forecast for the capital, fetched ${esc(new Date(f.snapshot).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))} (live weather is busy right now)` : 'Open-Meteo · ' + (P ? 'searched place' : isUnit ? 'centre of the area' : 'capital coordinates from the World Bank')}</p>`;
    } catch (err) {
      if (this.node === n) body.innerHTML = `<p class="muted">Weather is unavailable right now (${esc(err.message)}).</p>`;
    }
  }

  // ---------------------------------------------------------------- news
  newsState(n) {
    const key = n.key + (this.english ? ':en' : '');
    if (!this.news.has(key)) {
      const st = { gdelt: null, desk: null, wiki: null, err: {} };
      this.news.set(key, st);
      const app = this.app;
      const done = () => { if (this.node && this.subject(this.node) === n && this.tab === 'news') this.drawNews(n); };
      loadDesk().then(() => { st.desk = deskFor(n, app.atlas); done(); });
      wikiFor(n, app.atlas).then((r) => { st.wiki = r; }, (e) => { st.wiki = []; st.err.wiki = e.message; }).then(done);
      gdeltFor(n, app.atlas, { english: this.english }).then((r) => { st.gdelt = r; }, (e) => { st.gdelt = []; st.err.gdelt = e.message; }).then(done);
    }
    return this.news.get(key);
  }

  /** What the news is about: the searched place if there is one, else the panel's place. */
  subject(n) { return this.place && this.node === n ? this.place.node : n; }

  newsTab(body, n) {
    body.innerHTML = `
      <div class="nf">
        <div class="chips">${[['all', t('all')], ['gdelt', t('localPress')], ['desk', t('newsDesk')], ['wiki', t('wikipedia')]].map(([k, l]) => `<button class="chip ${this.newsFilter === k ? 'on' : ''}" data-nf="${k}">${l}<span class="cnt" data-count="${k}"></span></button>`).join('')}</div>
        <label class="nf-en"><input type="checkbox" data-en ${this.english ? 'checked' : ''} /> ${t('englishOnly')}</label>
      </div>
      <p class="muted nf-sum" data-sum>Gathering stories…</p>
      <div class="news-list" data-list></div>
      <p class="src" data-src></p>`;
    this.drawNews(this.subject(n));
  }

  drawNews(n) {
    const body = this.el.querySelector('[data-body]');
    if (!body || !body.querySelector('[data-list]')) return;
    const st = this.newsState(n);
    const lists = { gdelt: st.gdelt || [], desk: st.desk || [], wiki: st.wiki || [] };
    for (const k of Object.keys(lists)) {
      const c = body.querySelector(`[data-count="${k}"]`);
      if (c) c.textContent = st[k] ? lists[k].length : '…';
    }
    const allc = body.querySelector('[data-count="all"]');
    if (allc) allc.textContent = lists.gdelt.length + lists.desk.length + lists.wiki.length;
    let items;
    if (this.newsFilter === 'all') {
      // Keep it many-voiced: at most three stories per outlet, newest first.
      const per = new Map();
      items = [...lists.desk, ...lists.wiki, ...lists.gdelt]
        .sort((a, b) => (b.t || 0) - (a.t || 0))
        .filter((i) => { per.set(i.source, (per.get(i.source) || 0) + 1); return per.get(i.source) <= 3; })
        .slice(0, 70);
    } else items = lists[this.newsFilter].slice(0, 80);
    const outlets = new Set(items.map((i) => i.source));
    const pending = ['gdelt', 'desk', 'wiki'].filter((k) => !st[k]).map((k) => NEWS_KIND[k]);
    body.querySelector('[data-sum]').textContent = items.length
      ? `${items.length} stories from ${outlets.size} outlets${pending.length ? ` · still loading ${pending.join(', ')}…` : ''}`
      : pending.length ? 'Gathering stories…' : 'No stories found in the last few days.';
    const foreign = (i) => i.lang && i.lang !== 'English';
    body.querySelector('[data-list]').innerHTML = items.map((i) => `
      <article class="news">
        <div class="news-m"><span class="nb nb-${i.kind}">${NEWS_KIND[i.kind]}</span><b>${esc(i.source)}</b>${i.where ? ` · ${esc(i.where)}` : ''}${foreign(i) ? ` · <span class="lang">${esc(i.lang)}</span> · <a class="tr" href="https://translate.google.com/translate?sl=auto&tl=en&u=${encodeURIComponent(i.link)}" target="_blank" rel="noopener noreferrer">translate</a>` : ''}${i.t ? ` · ${timeAgo(i.t)}` : ''}</div>
        <a class="news-t" href="${esc(i.link)}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>
        ${i.summary ? `<div class="news-s">${esc(i.summary)}</div>` : ''}
        ${i.topic ? `<div class="news-s">${esc(i.topic)}</div>` : ''}
      </article>`).join('');
    const d = deskInfo();
    const errs = Object.entries(st.err).map(([k, v]) => `${NEWS_KIND[k]} unavailable (${esc(v)})`);
    body.querySelector('[data-src]').innerHTML = `<b>Local press</b>: <a href="https://www.gdeltproject.org" target="_blank" rel="noopener">GDELT</a>, outlets based in the place, last 3 days. ` +
      `<b>News desk</b>: ${d ? `${d.outlets} regional and national outlets via RSS, refreshed ${timeAgo(Date.parse(d.updated))}` : 'not available in this build'}. ` +
      `<b>Wikipedia</b>: <a href="https://en.wikipedia.org/wiki/Portal:Current_events" target="_blank" rel="noopener">Current events</a>, last 3 days.` +
      (errs.length ? `<br>${errs.join(' · ')}` : '');
  }

  // ---------------------------------------------------------------- facts
  factsTab(body, n) {
    const app = this.app;
    const ctx = { atlas: app.atlas, weatherFor: (c) => app.weatherFor(c) };
    const local = computedFacts(n, ctx);
    const li = (f, i) => `
      <li class="fact"><span class="fact-i">${f.icon}</span><div><p>${f.html}</p><span class="fact-src">${esc(f.src)}</span></div>
      <button class="icon" data-save="${i}" title="Save to this place's jar" aria-label="Save fact to jar">＋</button></li>`;
    this.facts = local;
    body.innerHTML = `
      <div data-wiki></div>
      <ol class="facts" data-facts>${local.map(li).join('')}</ol>
      <p class="muted" data-more>Asking Wikidata…</p>`;
    wikidataFacts(n, app.atlas)
      .then(async ({ facts, article }) => {
        if (this.node !== n || this.tab !== 'facts') return;
        const start = this.facts.length;
        this.facts = this.facts.concat(facts);
        body.querySelector('[data-facts]').insertAdjacentHTML('beforeend', facts.map((f, i) => li(f, start + i)).join(''));
        body.querySelector('[data-more]').textContent = '';
        const wp = await wikipediaSummary(n, article).catch(() => null);
        if (wp?.extract && this.node === n && this.tab === 'facts') {
          body.querySelector('[data-wiki]').innerHTML = `<blockquote class="wp"><p>${esc(wp.extract)}</p><a href="${esc(wp.url)}" target="_blank" rel="noopener">Wikipedia · ${esc(wp.title)} ↗</a></blockquote>`;
        }
      })
      .catch(() => { const m = body.querySelector('[data-more]'); if (m) m.textContent = 'Wikidata is unavailable right now.'; });
  }


  onClick(e) {
    const nf = e.target.closest('[data-nf]');
    if (nf) { this.newsFilter = nf.dataset.nf; this.newsTab(this.el.querySelector('[data-body]'), this.node); return; }
    const en = e.target.closest('[data-en]');
    if (en) { this.english = en.checked; this.newsTab(this.el.querySelector('[data-body]'), this.node); return; }
    const save = e.target.closest('[data-save]');
    if (save && this.facts) {
      const f = this.facts[+save.dataset.save];
      account.update(this.node.key, this.node.name, (p) => p.notes.push({ id: uid(), text: `Fun fact: ${f.text}`, at: Date.now() }));
      save.textContent = '✓';
      save.disabled = true;
      this.updateTabs();
      this.app.refreshPins();
      return;
    }
    const tab = e.target.closest('[data-tab]');
    if (tab) { this.tab = tab.dataset.tab; this.render(); return; }
    const go = e.target.closest('[data-go]');
    if (go) { this.app.goKey(go.dataset.go); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') this.app.go(this.app.atlas.world);
    else if (act === 'up') this.app.up();
    else if (act === 'unplace') { this.place = null; this.app.labels.remove('search:spot'); this.render(); }
    else if (act === 'pieces') this.app.go(this.node, 'pieces');
    else if (act === 'break') this.app.breakDown(this.node);
    else if (act === 'assemble') this.app.go(this.node.kind === 'unit' ? this.node.country : this.node, 'country');
  }
}
