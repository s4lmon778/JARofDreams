import { population } from '../data/geo.js';
import { loadForecast, describe } from '../services/weather.js';
import { tempColor } from '../globe/weatherLayer.js';
import { renderJar, jarCount } from './jar.js';
import { esc, compact, km2, money, deg, flagUrl } from './format.js';

const KIND = { world: 'Planet', region: 'Region', subregion: 'Subregion', country: 'Country', pieces: 'Pieces' };

const tempChip = (t) => (Number.isFinite(t) ? `<span class="tchip" style="--t:#${tempColor(t).getHexString()}">${deg(t)}</span>` : '');

export class Panel {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.tab = 'overview';
    this.node = null;
    this.level = null;
    el.addEventListener('click', (e) => this.onClick(e));
  }

  show(node, level) {
    const changed = this.node !== node;
    this.node = node;
    this.level = level;
    if (changed && this.tab === 'weather' && node.kind === 'world') this.tab = 'overview';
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
    if (this.tab === 'jar') { this.updateTabs(); return; }
    this.render();
  }

  render() {
    const n = this.node;
    const level = this.level;
    const kicker = n.kind === 'country'
      ? `${KIND[level]} · ${esc(n.subregion)}`
      : n.kind === 'subregion' ? `Subregion · ${esc(n.parent.name)}` : KIND[n.kind];
    const flag = n.kind === 'country' && n.meta.cca2 ? `<img class="flag" src="${flagUrl(n.meta.cca2, 80)}" alt="" width="40" height="27" loading="lazy" />` : '';
    this.el.innerHTML = `
      <header class="p-head">
        <div>
          <div class="kicker">${kicker}</div>
          <h2>${flag}<span>${esc(n.name)}</span></h2>
          ${n.kind === 'country' && n.meta.official && n.meta.official !== n.name ? `<div class="sub">${esc(n.meta.official)}</div>` : ''}
        </div>
        <button class="icon close" data-act="close" aria-label="Close panel">×</button>
      </header>
      <nav class="tabs" role="tablist">
        ${['overview', 'weather', 'jar'].map((t) => `<button role="tab" class="tab ${this.tab === t ? 'on' : ''}" data-tab="${t}">${t === 'jar' ? 'Jar' : t[0].toUpperCase() + t.slice(1)}${t === 'jar' ? `<span class="badge" data-badge>${jarCount(n.key) || ''}</span>` : ''}</button>`).join('')}
      </nav>
      <div class="p-body" data-body></div>`;
    const body = this.el.querySelector('[data-body]');
    if (this.tab === 'overview') body.innerHTML = this.overview(n, level);
    else if (this.tab === 'weather') this.weather(body, n);
    else renderJar(body, n, { onChange: () => { this.updateTabs(); this.app.refreshPins(); } });
  }

  updateTabs() {
    const b = this.el.querySelector('[data-badge]');
    if (b && this.node) b.textContent = jarCount(this.node.key) || '';
  }

  readout(label, value, note = '') {
    return `<div class="ro"><div class="ro-l">${label}</div><div class="ro-v">${value}</div>${note ? `<div class="ro-n">${note}</div>` : ''}</div>`;
  }

  overview(n, level) {
    const app = this.app;
    if (n.kind === 'country') {
      const m = n.meta;
      const L = n.live || {};
      const w = app.weatherFor(n);
      const pop = L.pop ?? m.population;
      const lands = n.lands;
      const lines = [
        `<div class="grid">`,
        this.readout('Capital', esc(m.capital || '—'), w ? `${tempChip(w.temp)} ${describe(w.code)[1]} ${esc(describe(w.code)[0])} now` : ''),
        this.readout('Population', compact(pop, 2), L.popYear ? `<span class="live">World Bank ${L.popYear}</span>` : m.popYear ? `snapshot ${m.popYear}` : ''),
        this.readout('GDP per person', money(L.gdpPc), L.gdpPcYear ? `<span class="live">World Bank ${L.gdpPcYear}</span>` : ''),
        this.readout('Life expectancy', L.lifeExp ? L.lifeExp.toFixed(1) + ' yrs' : '—', L.urban ? `${L.urban.toFixed(0)}% live in cities` : ''),
        this.readout('Area on this globe', km2(n.area), m.area ? `official ${km2(m.area)}` : ''),
        this.readout('Lands', `${lands.length}`, lands.length > 1 ? 'mainland and islands' : 'one landmass'),
        `</div>`,
        m.languages?.length ? `<div class="kv"><span>Languages</span>${esc(m.languages.join(', '))}</div>` : '',
        m.currencies?.length ? `<div class="kv"><span>Currency</span>${esc(m.currencies.join(', '))}</div>` : '',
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
        lines.push(`<h4>Lands</h4><div class="bars">${lands.slice(0, 6).map((l, i) => `
          <div class="bar"><span class="bar-l">${i === 0 ? 'Mainland' : 'Land ' + (i + 1)}</span>
          <span class="bar-t"><i style="width:${Math.max(2, (l.area / n.area) * 100).toFixed(1)}%"></i></span>
          <span class="bar-v">${((l.area / n.area) * 100).toFixed(l.area / n.area < 0.01 ? 2 : 1)}%</span></div>`).join('')}</div>`);
      }
      lines.push(`<div class="actions">
        ${level === 'pieces'
          ? `<button class="btn" data-act="assemble">Reassemble</button>`
          : `<button class="btn accent" data-act="pieces">Break into pieces</button>`}
        <button class="btn ghost" data-act="up">Up to ${esc(n.subregion)}</button>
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
        ${this.readout('Countries', n.members.length)}
        ${this.readout('People', compact(pop, 2), app.liveReady ? '<span class="live">World Bank</span>' : '')}
        ${this.readout('Land area', km2(n.area))}
        ${this.readout(n.kind === 'subregion' ? 'Region' : n.kind === 'world' ? 'Regions' : 'Subregions', n.kind === 'subregion' ? esc(n.parent.name) : n.children.length)}
      </div>
      <h4>${n.kind === 'subregion' ? 'Countries' : n.kind === 'world' ? 'Regions' : 'Subregions'} <span class="muted">by population · tap to tear down</span></h4>
      <div class="rows">${sorted.map(([r, v]) => {
        const w = r.kind === 'country' ? app.weatherFor(r) : null;
        return `<button class="row" data-go="${esc(r.key)}">
          <span class="row-n">${r.kind === 'country' ? `<span class="em">${r.meta.flag || '·'}</span>` : ''}${esc(r.name)}</span>
          <span class="bar-t"><i style="width:${((v / max) * 100).toFixed(1)}%"></i></span>
          <span class="row-v">${compact(population(r))}</span>${w ? tempChip(w.temp) : r.kind !== 'country' ? `<span class="row-c">${r.members.length}</span>` : ''}
        </button>`;
      }).join('')}</div>
      ${n.kind !== 'world' ? `<div class="actions"><button class="btn ghost" data-act="up">Up a level</button></div>` : ''}`;
  }

  async weather(body, n) {
    const app = this.app;
    if (n.kind !== 'country') {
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
    const ll = n.meta.capLatLng || n.meta.latlng || [n.centroid[1], n.centroid[0]];
    body.innerHTML = `<p class="muted">Loading forecast for ${esc(n.meta.capital || n.name)}…</p>`;
    try {
      const f = await loadForecast(ll[0], ll[1]);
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
          <div><div class="wx-temp">${deg(c.temperature_2m)}</div><div class="wx-label">${esc(label)} in ${esc(n.meta.capital || n.name)}</div></div>
        </div>
        <div class="grid">
          ${this.readout('Feels like', deg(c.apparent_temperature))}
          ${this.readout('Wind', Math.round(c.wind_speed_10m) + ' km/h')}
          ${this.readout('Humidity', Math.round(c.relative_humidity_2m) + '%')}
          ${this.readout('Local time', esc((c.time || '').slice(11, 16)), esc(f.timezone_abbreviation || ''))}
        </div>
        <h4>Next days</h4>
        <div class="wx-days">${days.map((d) => `
          <div class="wx-day">
            <span class="wx-d">${new Date(d.t + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' })}</span>
            <span class="em">${describe(d.code)[1]}</span>
            <span class="wx-range"><i style="left:${(((d.lo - lo) / span) * 100).toFixed(1)}%;right:${(((hi - d.hi) / span) * 100).toFixed(1)}%"></i></span>
            <span class="wx-hl">${deg(d.lo)} / ${deg(d.hi)}</span>
            <span class="muted">${d.p != null ? d.p + '%' : ''}</span>
          </div>`).join('')}</div>
        <p class="src">Open-Meteo · capital coordinates from the World Bank</p>`;
    } catch (err) {
      if (this.node === n) body.innerHTML = `<p class="muted">Weather is unavailable right now (${esc(err.message)}).</p>`;
    }
  }

  onClick(e) {
    const tab = e.target.closest('[data-tab]');
    if (tab) { this.tab = tab.dataset.tab; this.render(); return; }
    const go = e.target.closest('[data-go]');
    if (go) { this.app.goKey(go.dataset.go); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') this.app.go(this.app.atlas.world);
    else if (act === 'up') this.app.up();
    else if (act === 'pieces') this.app.go(this.node, 'pieces');
    else if (act === 'assemble') this.app.go(this.node, 'country');
  }
}
