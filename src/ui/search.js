import * as THREE from 'three';
import { ll2v } from '../data/geo.js';
import { esc, flagUrl, compact } from './format.js';
import { t, placeName, nativeName, getLang, loadCities, cityName, LANGS } from '../i18n/index.js';

// Search for any place. Three modes:
//   Go       jump straight to it (a country or region opens; a city or town flies in close)
//   Weather  jump there and open its forecast (a city gets its own, not the capital's)
//   News     jump there and open its news (a city gets stories that name it)
// Countries, regions and ~7,000 cities are matched locally in every language they're named in;
// anything else (towns, villages, landmarks) comes from Open-Meteo's geocoder (keyless, CORS).
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const MODES = [['go', 'searchGo'], ['weather', 'weather'], ['news', 'news']];

const fold = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** 0 exact, 1 starts with, 2 a word starts with, 3 contains, -1 no match. */
function rank(q, text) {
  const s = fold(text);
  if (!s) return -1;
  if (s === q) return 0;
  if (s.startsWith(q)) return 1;
  const i = s.indexOf(q);
  if (i < 0) return -1;
  return /[\s\-'(,.]/.test(s[i - 1]) ? 2 : 3;
}
// Every country's name in every interface language, so "Allemagne" finds Germany in English too.
const allNames = new Map();
function namesOf(c) {
  if (allNames.has(c.id)) return allNames.get(c.id);
  const m = c.meta || {};
  const out = [c.name, m.official, ...(m.natives || []).map((x) => x[1])];
  if (m.cca2) for (const l of LANGS) { try { out.push(new Intl.DisplayNames([l.code], { type: 'region' }).of(m.cca2)); } catch { /* old browser */ } }
  const list = [...new Set(out.filter(Boolean))];
  allNames.set(c.id, list);
  return list;
}
const best = (q, names) => names.reduce((m, n) => { const r = rank(q, n); return r >= 0 && (m < 0 || r < m) ? r : m; }, -1);

export class Search {
  constructor(app) {
    this.app = app;
    this.mode = 'go';
    this.results = [];
    this.active = 0;
    this.seq = 0;
    this.cities = [];
    loadCities().then((c) => { this.cities = c || []; if (this.input.value) this.update(); });
    this.el = document.getElementById('search');
    this.el.innerHTML = `
      <svg class="s-ico" viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.2" /><path d="M12.5 12.5 17 17" /></svg>
      <input id="q" type="search" autocomplete="off" spellcheck="false" aria-label="Search places" aria-controls="s-list" aria-autocomplete="list" />
      <div class="s-modes" role="radiogroup" aria-label="What to show">${MODES.map(([m]) => `<button type="button" role="radio" data-mode="${m}"></button>`).join('')}</div>
      <div class="s-list" id="s-list" role="listbox" hidden></div>`;
    this.input = this.el.querySelector('#q');
    this.list = this.el.querySelector('#s-list');
    this.applyLang();
    this.bind();
  }

  applyLang() {
    this.input.placeholder = t('searchPh');
    for (const b of this.el.querySelectorAll('[data-mode]')) {
      const m = MODES.find(([k]) => k === b.dataset.mode);
      b.textContent = t(m[1]);
      b.classList.toggle('on', m[0] === this.mode);
      b.setAttribute('aria-checked', m[0] === this.mode);
    }
    if (!this.list.hidden) this.draw();
  }

  bind() {
    this.input.addEventListener('input', () => this.update());
    this.input.addEventListener('focus', () => { if (this.input.value.trim()) this.update(); });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!this.results.length) return;
        this.active = (this.active + (e.key === 'ArrowDown' ? 1 : -1) + this.results.length) % this.results.length;
        this.draw();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const r = this.results[this.active];
        if (r) this.pick(r);
      } else if (e.key === 'Tab' && e.shiftKey === false && this.input.value.trim() && this.results.length) {
        // Tab cycles the mode while results are showing.
        e.preventDefault();
        const i = MODES.findIndex(([m]) => m === this.mode);
        this.setMode(MODES[(i + 1) % MODES.length][0]);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        if (this.input.value) { this.input.value = ''; this.close(); } else this.input.blur();
      }
    });
    this.el.addEventListener('mousedown', (e) => { if (e.target.closest('[data-mode],[data-i]')) e.preventDefault(); });
    this.el.addEventListener('click', (e) => {
      const m = e.target.closest('[data-mode]');
      if (m) { this.setMode(m.dataset.mode); this.input.focus(); return; }
      const row = e.target.closest('[data-i]');
      if (row) this.pick(this.results[+row.dataset.i]);
    });
    document.addEventListener('pointerdown', (e) => { if (!this.el.contains(e.target)) this.close(); }, true);
    window.addEventListener('keydown', (e) => {
      const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
      if (!typing && (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key === 'k'))) { e.preventDefault(); this.input.focus(); this.input.select(); }
    });
  }

  setMode(m) {
    this.mode = m;
    this.applyLang();
  }

  close() { this.list.hidden = true; this.el.classList.remove('open'); }

  // ---------------------------------------------------------------- matching
  local(q) {
    const { atlas } = this.app;
    const out = [];
    for (const c of atlas.countries) {
      const m = c.meta || {};
      const names = [placeName(c), nativeName(c), ...namesOf(c)];
      let r = best(q, names);
      if (r < 0 && q.length <= 3 && (fold(m.cca2) === q || fold(c.id) === q)) r = 0;
      if (r >= 0) out.push({ type: 'country', node: c, r, pop: c.live?.pop ?? m.population ?? 0, name: placeName(c), sub: `${t('kindCountry')} · ${placeName(atlas.subregionOf?.(c) || { kind: 'x', name: c.subregion })}`, cca2: m.cca2 });
    }
    for (const g of [...atlas.regions, ...atlas.subregions]) {
      const r = best(q, [placeName(g), g.name]);
      if (r >= 0) out.push({ type: 'region', node: g, r: r + 0.5, pop: 1e10, name: placeName(g), sub: `${t(g.kind === 'region' ? 'kindRegion' : 'kindSubregion')} · ${g.members.length} ${t('countries').toLowerCase()}` });
    }
    for (const city of this.cities) {
      const names = [city.n, ...Object.values(city.l || {})];
      const r = best(q, names);
      if (r < 0) continue;
      const c = atlas.country(city.c);
      out.push({ type: 'city', r, pop: city.p || 0, lat: city.a, lon: city.o, name: cityName(city), en: city.n, country: c, cca2: c?.meta?.cca2, sub: [city.k ? t('capital') : null, city.r, c ? placeName(c) : null].filter(Boolean).join(' · ') });
    }
    // Exact and starts-with matches first; within a rank, bigger places first (countries edge out cities).
    out.sort((a, b) => a.r - b.r || (b.type === 'country') - (a.type === 'country') || b.pop - a.pop);
    return out.slice(0, 9);
  }

  async remote(q, seq) {
    try {
      const lang = getLang();
      const res = await fetch(`${GEOCODE}?name=${encodeURIComponent(q)}&count=8&language=${lang}&format=json`);
      if (!res.ok || seq !== this.seq) return;
      const json = await res.json();
      if (seq !== this.seq) return;
      const { atlas } = this.app;
      const byCca2 = new Map(atlas.countries.map((c) => [c.meta?.cca2, c]));
      const near = (r) => this.results.some((x) => x.lat != null && Math.abs(x.lat - r.latitude) < 0.25 && Math.abs(x.lon - r.longitude) < 0.25);
      const add = (json.results || [])
        .filter((r) => !near(r))
        .map((r) => {
          const c = byCca2.get(r.country_code);
          return { type: 'place', r: 4, pop: r.population || 0, lat: r.latitude, lon: r.longitude, name: r.name, en: r.name, country: c, cca2: r.country_code, sub: [r.admin2, r.admin1, c ? placeName(c) : r.country].filter(Boolean).join(' · ') };
        });
      if (!add.length) { if (!this.results.length) this.draw(true); return; }
      this.results = [...this.results, ...add].slice(0, 14);
      this.draw();
    } catch { if (seq === this.seq && !this.results.length) this.draw(true); }
  }

  update() {
    const q = fold(this.input.value);
    const seq = ++this.seq;
    clearTimeout(this.timer);
    if (!q) { this.results = []; this.close(); return; }
    this.results = this.local(q);
    this.active = 0;
    this.draw(false, q.length >= 2);
    if (q.length >= 2) this.timer = setTimeout(() => this.remote(this.input.value.trim(), seq), 260);
  }

  draw(none = false, searching = false) {
    const ico = { country: '', region: '◍', city: '●', place: '◦' };
    const verb = { go: t('searchGo'), weather: t('weather'), news: t('news') }[this.mode];
    const rows = this.results.map((r, i) => `
      <button type="button" class="s-row ${i === this.active ? 'on' : ''}" role="option" aria-selected="${i === this.active}" data-i="${i}">
        ${r.cca2 && (r.type === 'country' || r.type === 'city' || r.type === 'place') ? `<img class="s-flag" src="${flagUrl(r.cca2, 40)}" alt="" width="20" height="14" loading="lazy" />` : `<span class="s-dot">${ico[r.type]}</span>`}
        <span class="s-n"><b>${esc(r.name)}</b>${r.en && r.en !== r.name ? ` <span class="muted">${esc(r.en)}</span>` : ''}<small>${esc(r.sub)}${r.pop && r.type !== 'region' && r.type !== 'country' ? ` · ${compact(r.pop)}` : ''}</small></span>
        ${i === this.active ? `<span class="s-go">${esc(verb)} ↵</span>` : ''}
      </button>`).join('');
    this.list.innerHTML = rows || `<div class="s-empty muted">${none ? t('searchNone') : t('searching')}</div>`;
    if (searching && rows) this.list.insertAdjacentHTML('beforeend', `<div class="s-more muted">${t('searching')}</div>`);
    this.list.hidden = false;
    this.el.classList.add('open');
    this.list.querySelector('.s-row.on')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- going there
  pick(r) {
    const app = this.app;
    if (!r) return;
    this.close();
    this.input.blur();
    this.input.value = '';
    if (app.mode === 'game') app.games.stop();
    if (app.globe.riding) app.toggleRide();
    if (app.satCard.item) app.closeSat();
    app.panel.tab = this.mode === 'go' ? 'overview' : this.mode;
    if (r.node) {
      app.go(r.node);
      // At world level a region's weather or news needs the panel open on it.
      return;
    }
    const { lat, lon } = r;
    const c = r.country;
    if (!c) {
      // Open sea or a territory this globe doesn't draw: fly there and mark it.
      app.go(app.atlas.world);
      app.globe.flyTo(ll2v(lat, lon), 2.2, 1.5);
      this.spot(r, null);
      if (this.mode !== 'go') app.toast(`${r.name} isn't inside a country on this globe, so there's no ${this.mode} for it here.`);
      return;
    }
    app.go(c);
    app.panel.place = { name: r.name, lat, lon, country: c, node: { kind: 'unit', place: true, name: r.en || r.name, key: `place:${lat.toFixed(3)},${lon.toFixed(3)}`, country: c } };
    app.panel.render();
    const at = this.spot(r, c);
    // Fly in closer than the country view, straight over the place. The country block lifts and
    // slides out while it opens, so aim where its top will be once it has settled.
    setTimeout(() => {
      if (app.panel.place?.lat !== lat) return;
      const p = at(new THREE.Vector3());
      app.globe.flyTo(p, Math.max(1.75, p.length() + 0.75), 1.2);
    }, 650);
  }

  /** A marker on the searched place, riding on top of its country's block. */
  spot(r, c) {
    const g = this.app.globe;
    const v0 = ll2v(r.lat, r.lon);
    const anchor = (out) => {
      const v = c && g.views.get(c.key);
      out.copy(v0).multiplyScalar((g.topR ? g.topR(r.lon, r.lat) : 1.02) + 0.004);
      if (v) out.add(v.group.position);
      return out;
    };
    this.app.labels.set('search:spot', {
      anchor,
      html: `<div class="lbl-body tag found"><b>${esc(r.name)}</b>${r.en && r.en !== r.name ? `<span class="nat">${esc(r.en)}</span>` : ''}</div>`,
      cls: 'tagged callout',
      lead: 30,
      always: true,
    });
    return anchor;
  }
}
