import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './style.css';

import { buildAtlas, pathOf } from './data/geo.js';
import { Globe } from './globe/globe.js';
import { loadTerrain } from './globe/terrain.js';
import { LAYERS } from './globe/cutaway.js';
import { tempColor } from './globe/weatherLayer.js';
import { Labels } from './ui/labels.js';
import { Panel } from './ui/panel.js';
import { Tour } from './ui/tour.js';
import { jarCount } from './ui/jar.js';
import { esc, compact, deg } from './ui/format.js';
import { GameHost } from './games/host.js';
import { account } from './services/account.js';
import { loadIndicators } from './services/worldbank.js';
import { loadGlobalWeather, describe } from './services/weather.js';
import { RideGuide } from './ui/rideguide.js';
import { Search } from './ui/search.js';
import { loadDesk } from './services/news.js';
import { loadSatellites } from './services/sats.js';
import { nextLevel, childrenOf, unitPath, getUnit, levelLabel, unitLabel, adminLevels } from './services/admin.js';
import { terrainUniforms } from './globe/terrain.js';
import { Stats } from './ui/stats.js';
import { SatCard } from './ui/satcard.js';
import { sim } from './util/simclock.js';
import { t, placeName, nativeName, bothNames, LANGS, getLang, setLang, onLang, isRTL, loadUnitLabels, levelName } from './i18n/index.js';

const $ = (s) => document.querySelector(s);
const size = (n) => (n.members ? n.members.length : 1);

class App {
  constructor(terrain) {
    this.atlas = buildAtlas();
    this.globe = new Globe($('#stage'), this.atlas, terrain);
    this.labels = new Labels($('#labels'), this.globe);
    this.panel = new Panel($('#panel'), this);
    this.games = new GameHost(this);
    this.tour = new Tour(this);
    this.satCard = new SatCard(this);
    this.stats = new Stats(this);
    this.search = new Search(this);
    this.nightOn = true;
    this.mode = 'explore';
    this.explode = 0.5;
    this.focus = { level: 'world', node: this.atlas.world, explode: this.explode };
    this.weather = new Map();
    this.weatherReady = false;
    this.liveReady = false;
    this.weatherOn = false;
    this.cutawayOn = false;
    this.modalOpen = false;

    this.bindGlobe();
    this.bindDock();
    this.bindKeys();
    account.on((type, detail) => this.onAccount(type, detail));
    this.renderAuth();
    this.renderCrumbs();
    this.applyLang();
    onLang(() => this.onLangChange());
    this.globe.on('quality', () => { this.renderQuality(); this.stats?.render(); });
    this.renderQuality();
  }

  // ------------------------------------------------------------ language
  /** Static interface text (dock, help, tour pill) in the current language. */
  applyLang() {
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    const code = document.querySelector('[data-langcode]');
    if (code) code.textContent = getLang().toUpperCase();
    for (const id of ['panel', 'gamecard', 'satcard', 'modal']) document.getElementById(id).dir = isRTL() ? 'rtl' : 'ltr';
  }

  onLangChange() {
    this.applyLang();
    this.search.applyLang();
    this.setDockMin(this.dockMin, false);
    this.renderQuality();
    this.renderCrumbs();
    this.focusLabels();
    this.refreshPins();
    this.renderAuth();
    if (this.panel.node) this.panel.render();
    if (this.satCard.item) this.satCard.render();
    // Official units: fetch their names in the new language too.
    const kids = this.focus.level === 'parts' ? this.focus.node.children : this.focus.level === 'unit' ? this.focus.node.parent.children : null;
    if (kids?.length) this.unitNames(kids, this.focus.node);
  }

  unitNames(units, node) {
    loadUnitLabels(units).then(() => {
      if (this.focus.node !== node) return;
      this.focusLabels();
      this.renderCrumbs();
      if (this.panel.node) this.panel.render();
    });
  }

  /** Quality label on the bar: the chosen mode, plus the tier Auto is running at. */
  renderQuality() {
    const g = this.globe;
    const key = { auto: 'qAuto', low: 'qLow', medium: 'qMedium', high: 'qHigh' };
    const el = document.querySelector('[data-qlabel]');
    if (el) el.textContent = g.quality === 'auto' ? `${t('qAuto')} · ${t(key[g.tier])}` : t(key[g.quality]);
  }

  toggleQualityMenu() {
    const m = document.getElementById('qmenu');
    if (!m.hidden) { m.hidden = true; return; }
    document.getElementById('langmenu').hidden = true;
    this.closeSatMenu();
    const opts = [['auto', 'qAuto', 'qAutoD'], ['low', 'qLow', 'qLowD'], ['medium', 'qMedium', 'qMediumD'], ['high', 'qHigh', 'qHighD']];
    m.innerHTML = `<div class="kicker">${t('quality')}</div>` + opts.map(([q, k, d]) => `<button role="menuitemradio" aria-checked="${this.globe.quality === q}" class="lm qm ${this.globe.quality === q ? 'on' : ''}" data-q="${q}"><span><b>${t(k)}</b><small>${t(d)}</small></span></button>`).join('');
    m.hidden = false;
    m.onclick = (e) => {
      const b = e.target.closest('[data-q]');
      if (!b) return;
      this.globe.setQuality(b.dataset.q);
      m.hidden = true;
    };
    setTimeout(() => {
      const away = (e) => { if (!m.contains(e.target) && !e.target.closest('[data-act="quality"]')) { m.hidden = true; document.removeEventListener('pointerdown', away, true); } };
      document.addEventListener('pointerdown', away, true);
    });
  }

  /** The satellites button opens upward into a list of every tracked satellite, grouped by job. */
  toggleSatMenu() {
    const m = document.getElementById('satmenu');
    if (!m.hidden) return this.closeSatMenu();
    document.getElementById('langmenu').hidden = true;
    document.getElementById('qmenu').hidden = true;
    const items = this.globe.fleet.items;
    const GROUPS = [['station', 'Space stations'], ['telescope', 'Telescopes'], ['earth', 'Earth watchers'], ['weather', 'Weather'], ['navigation', 'Navigation']];
    const known = new Set(GROUPS.map(([k]) => k));
    const groups = [...GROUPS, ...[...new Set(items.map((i) => i.sat.kind))].filter((k) => !known.has(k)).map((k) => [k, k[0].toUpperCase() + k.slice(1)])];
    const sel = this.satCard.item;
    const row = (it) => {
      const alt = it.info ? `${Math.round(it.info.alt).toLocaleString('en-US')} km` : '';
      return `<button role="menuitemradio" aria-checked="${it === sel}" class="lm qm ${it === sel ? 'on' : ''}" data-sat="${it.sat.id}"><span><b>${esc(it.sat.name)}</b>${it.sat.full && it.sat.full !== it.sat.name ? `<small>${esc(it.sat.full)}</small>` : it.sat.note ? `<small>${esc(it.sat.note)}</small>` : ''}</span><code>${alt}</code></button>`;
    };
    m.innerHTML = `<div class="kicker">${t('sats')} · ${items.length}</div>` + (items.length
      ? groups.map(([k, label]) => {
        const list = items.filter((i) => i.sat.kind === k);
        return list.length ? `<div class="sm-h">${label}</div>${list.map(row).join('')}` : '';
      }).join('')
      : '<p class="muted sm-h">Loading satellites…</p>');
    m.hidden = false;
    const btn = document.querySelector('[data-act="sats"]');
    btn?.setAttribute('aria-expanded', 'true');
    // Open straight above the button, kept on screen.
    if (btn) { const r = btn.getBoundingClientRect(), half = m.offsetWidth / 2 + 12; m.style.left = Math.min(window.innerWidth - half, Math.max(half, r.left + r.width / 2)) + 'px'; }
    m.onclick = (e) => {
      const b = e.target.closest('[data-sat]');
      if (!b) return;
      this.closeSatMenu();
      this.selectSat(items.find((i) => String(i.sat.id) === b.dataset.sat));
    };
    setTimeout(() => {
      const away = (e) => { if (!m.contains(e.target) && !e.target.closest('[data-act="sats"]')) { this.closeSatMenu(); document.removeEventListener('pointerdown', away, true); } };
      document.addEventListener('pointerdown', away, true);
    });
  }

  closeSatMenu() {
    const m = document.getElementById('satmenu');
    if (m) m.hidden = true;
    document.querySelector('[data-act="sats"]')?.setAttribute('aria-expanded', 'false');
  }

  toggleLangMenu() {
    document.getElementById('qmenu').hidden = true;
    this.closeSatMenu();
    const m = document.getElementById('langmenu');
    if (!m.hidden) { m.hidden = true; return; }
    m.innerHTML = `<div class="kicker">${t('language')}</div>` + LANGS.map((l) => `<button role="menuitemradio" aria-checked="${l.code === getLang()}" class="lm ${l.code === getLang() ? 'on' : ''}" data-lang="${l.code}" lang="${l.code}"><span>${l.name}</span><code>${l.code.toUpperCase()}</code></button>`).join('');
    m.hidden = false;
    m.onclick = (e) => {
      const b = e.target.closest('[data-lang]');
      if (!b) return;
      setLang(b.dataset.lang);
      m.hidden = true;
    };
    setTimeout(() => {
      const away = (e) => { if (!m.contains(e.target) && !e.target.closest('[data-act="lang"]')) { m.hidden = true; document.removeEventListener('pointerdown', away, true); } };
      document.addEventListener('pointerdown', away, true);
    });
  }

  /** A small globe tag: the name in the interface language, with the local name under it. */
  tagHTML(node) {
    const nat = nativeName(node);
    return `<div class="lbl-body tag"><b>${esc(placeName(node))}</b>${nat ? `<span class="nat">${esc(nat)}</span>` : ''}</div>`;
  }

  async boot() {
    await this.globe.warm();
    this.globe.start();
    const fromHash = this.nodeFromHash();
    if (fromHash) this.go(fromHash.node, fromHash.level);
    else this.globe.setFocus(this.focus, { fly: false });
    requestAnimationFrame(() => $('#loader').classList.add('gone'));
    setTimeout(() => $('#loader').remove(), 900);
    this.loadLive();
    this.loadWeather();
    // The snapshot holds 48 hours; re-read it now and then so "now" stays the current hour.
    setInterval(() => this.loadWeather(), 15 * 60000);
    loadDesk();
    this.loadSats();
    account.init();
    this.refreshPins();
  }

  // ------------------------------------------------------------ data
  async loadLive() {
    try {
      const data = await loadIndicators();
      for (const c of this.atlas.countries) c.live = data.get(c.id) || null;
      this.liveReady = true;
      this.panel.refresh();
    } catch (err) {
      console.warn('World Bank unavailable, using snapshot', err);
    }
  }

  async loadWeather() {
    const points = this.atlas.allMeta
      .map((m) => {
        const ll = m.capLatLng || m.latlng;
        return ll && { id: m.cca3, name: m.capital || m.name, place: m.name, lat: ll[0], lon: ll[1] };
      })
      .filter(Boolean);
    try {
      const list = await loadGlobalWeather(points);
      for (const w of list) this.weather.set(w.id, w);
      this.globe.weather.setData(list);
      this.weatherReady = true;
      this.panel.refresh();
      this.renderWeatherLegend();
    } catch (err) {
      console.warn('Open-Meteo unavailable', err);
      this.weatherError = true;
      this.panel.refresh();
    }
  }

  weatherFor(c) { return this.weather.get(c.id) || null; }

  // ------------------------------------------------------------ navigation
  panelInset() {
    const w = window.innerWidth;
    if (w < 760) return [0, Math.round(window.innerHeight * 0.5)];
    return [Math.min(430, Math.round(w * 0.34)) + 28, 0];
  }

  go(node, level = node.kind) {
    if (this.cutawayOn) this.setCutaway(false);
    if (node.kind === 'world') level = 'world';
    this.labels.remove('search:spot');
    this.focus = { level, node, explode: this.explode };
    if (level === 'world') { this.panel.hide(); this.globe.setInset(0, 0); }
    else { this.globe.setInset(...this.panelInset()); this.panel.show(node, level); }
    this.globe.setFocus(this.focus);
    this.renderCrumbs();
    this.focusLabels();
    const hash = level === 'world' ? '' : '#' + (level === 'pieces' ? 'pieces:' + node.id : node.key);
    history.replaceState(null, '', location.pathname + location.search + hash);
  }

  goKey(key) {
    if (key.startsWith('unit:')) { const u = getUnit(key); if (u) this.selectUnit(u); return; }
    if (key.startsWith('parts:')) { const n = this.atlas.byKey.get(key.slice(6)) || getUnit(key.slice(6)); if (n) this.breakDown(n); return; }
    const n = this.atlas.byKey.get(key);
    if (n) this.go(n);
  }

  // ------------------------------------------------------------ official subdivisions
  /** Splits a country or unit into its official parts at the next level (states, counties...). */
  async breakDown(X) {
    const country = X.kind === 'country' ? X : X.country;
    if (this.busy) return;
    this.busy = true;
    document.body.classList.add('busy');
    try {
      const level = await nextLevel(X);
      if (!level) {
        if (X.kind === 'country') {
          this.toast(`No official subdivisions published for ${X.name}; cutting it into grid pieces instead.`);
          this.go(X, 'pieces');
        } else this.toast(`${X.name} is as fine as ${country.name}'s official divisions go.`);
        return;
      }
      if (!X.children) this.toast(level.local ? `Loading the ${levelLabel(level)} of ${X.name} from ${level.via}…` : `Loading ${level.count.toLocaleString('en-US')} ${levelLabel(level)} of ${country.name} from geoBoundaries…`);
      const kids = await childrenOf(X);
      if (!kids.length) {
        this.toast(level.local ? `${X.name} is as fine as the boundary data goes.` : `No ${levelLabel(level)} found inside ${X.name}.`);
        if (this.panel.node) this.panel.render();
        return;
      }
      this.showAdmin(X, 'parts');
      this.unitNames(kids, X);
    } catch (err) {
      console.error(err);
      this.toast('Could not load official boundaries right now (' + err.message + ').');
    } finally {
      this.busy = false;
      document.body.classList.remove('busy');
    }
  }

  selectUnit(u) { if (u) this.showAdmin(u, 'unit'); }

  showAdmin(X, mode, { fly = true } = {}) {
    if (this.cutawayOn) this.setCutaway(false);
    const country = X.kind === 'country' ? X : X.country;
    const path = X.kind === 'unit' ? unitPath(X) : [];
    this.labels.remove('search:spot');
    this.focus = { level: mode, node: X, explode: this.explode };
    const nodes = mode === 'parts' ? [country, ...path] : [country, ...path.slice(0, -1)];
    this.globe.setInset(...this.panelInset());
    this.panel.show(X, mode);
    this.globe.setFocus({ level: 'admin', node: X, country, explode: this.explode }, { fly });
    this.globe.setAdmin({ country, nodes, mode, focus: X, explode: this.explode });
    this.renderCrumbs();
    this.focusLabels();
    history.replaceState(null, '', location.pathname + location.search + '#' + country.key);
  }

  nodeFromHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return null;
    if (h.startsWith('pieces:')) {
      const c = this.atlas.country(h.slice(7));
      return c ? { node: c, level: 'pieces' } : null;
    }
    const n = this.atlas.byKey.get(h);
    return n ? { node: n, level: n.kind } : null;
  }

  up() {
    const f = this.focus;
    if (f.level === 'world') return;
    if (f.level === 'pieces') return this.go(f.node, 'country');
    if (f.level === 'unit') return this.showAdmin(f.node.parent, 'parts');
    if (f.level === 'parts') return f.node.kind === 'country' ? this.go(f.node, 'country') : this.selectUnit(f.node);
    const path = pathOf(this.atlas, f.node);
    let i = path.length - 2;
    while (i > 0 && size(path[i]) === size(path[i + 1])) i--;
    this.go(path[i]);
  }

  /** Taps drill one level deeper toward the tapped country; outside the focus they jump across. */
  drill(c) {
    const f = this.focus;
    const depth = { world: 0, region: 1, subregion: 2, country: 3, pieces: 4 }[f.level];
    const path = pathOf(this.atlas, c);
    if (f.level === 'parts' || f.level === 'unit') return this.go(c);
    if (depth >= 3) {
      if (c === f.node) return f.level === 'country' ? this.breakDown(c) : this.go(c, 'country');
      return this.go(c);
    }
    const inside = depth === 0 || path[depth] === f.node;
    if (!inside) return this.go(path[depth]);
    let d = depth + 1;
    while (d < 3 && size(path[d]) === size(path[d + 1])) d++;
    this.go(path[d]);
  }

  // ------------------------------------------------------------ globe events
  bindGlobe() {
    const tip = $('#tooltip');
    this.globe.on('click', (hit) => {
      if (this.cutawayOn) return;
      if (!hit || hit.kind === 'ocean') return;
      if (hit.kind === 'sat') {
        if (this.mode === 'explore') this.selectSat(hit.item);
        return;
      }
      if (hit.kind === 'bar') {
        const c = this.atlas.country(hit.entry.id);
        if (c && this.mode === 'explore') this.go(c);
        return;
      }
      if (this.mode === 'game') { this.games.onCountry(hit.country, hit.point); return; }
      if (hit.kind === 'unit') {
        const f = this.focus;
        if (f.level === 'unit' && f.node === hit.unit) this.breakDown(hit.unit);
        else this.selectUnit(hit.unit);
        return;
      }
      this.drill(hit.country);
    });
    this.globe.on('hover', (hit, pos) => {
      if (!hit || !pos || hit.kind === 'ocean') { tip.classList.remove('on'); return; }
      let html = '';
      if (hit.kind === 'sat') {
        const p = hit.item.info;
        html = `<b>${esc(hit.item.sat.name)}</b> <span class="muted">${p ? Math.round(p.alt).toLocaleString('en-US') + ' km up' : ''}</span>`;
      } else if (hit.kind === 'bar') {
        const e = hit.entry;
        if (this.mode === 'game') { tip.classList.remove('on'); return; }
        html = `<b>${esc(e.name)}</b> <span class="muted">${esc(e.place)}</span><br>${deg(e.temp)} ${describe(e.code)[1]} ${esc(describe(e.code)[0])} · ${Math.round(e.wind ?? 0)} km/h`;
      } else if (hit.kind === 'unit') {
        html = `<b>${esc(bothNames(hit.unit))}</b> <span class="muted">${esc(unitLabel(hit.unit.level))}</span>`;
      } else {
        const c = hit.country;
        const w = this.mode === 'explore' ? this.weatherFor(c) : null;
        html = `<b>${esc(bothNames(c))}</b>${w ? ` <span class="muted">${deg(w.temp)} ${describe(w.code)[1]}</span>` : ''}`;
      }
      tip.innerHTML = html;
      tip.style.transform = `translate(${pos.x + 14}px, ${pos.y + 14}px)`;
      tip.classList.add('on');
    });
  }

  focusLabels() {
    const L = this.labels;
    L.clear('focus:');
    const { level, node } = this.focus;
    const g = this.globe;
    if (level === 'region' || level === 'subregion') {
      const members = node.members.slice().sort((a, b) => b.area - a.area).slice(0, level === 'region' ? 14 : 30);
      for (const c of members) {
        L.set('focus:' + c.key, {
          anchor: (out) => g.anchor(c, out, 0.004),
          html: this.tagHTML(c),
          cls: 'tagged',
          onClick: () => this.mode === 'explore' && this.drill(c),
        });
      }
    } else if (level === 'parts') {
      const kids = (node.children || []).slice().sort((a, b) => b.area - a.area).slice(0, 40);
      for (const u of kids) {
        L.set('focus:' + u.key, {
          anchor: (out) => g.anchor(u, out, 0.002),
          html: this.tagHTML(u),
          cls: 'tagged',
          onClick: () => this.selectUnit(u),
        });
      }
    } else if (level === 'unit') {
      L.set('focus:callout', {
        anchor: (out) => g.anchor(node, out, 0.004),
        html: `<div class="lbl-body big"><b>${esc(placeName(node))}</b>${nativeName(node) ? `<span class="nat">${esc(nativeName(node))}</span>` : ''}<span>${esc(unitLabel(node.level))} · ${t('tapAgainUnit')}</span></div>`,
        cls: 'callout',
        lead: 40,
      });
    } else if (level === 'country' || level === 'pieces') {
      const tiles = level === 'pieces' ? g.views.get(node.key).ensureTiles().length : 0;
      L.set('focus:callout', {
        anchor: (out) => g.anchor(node, out, 0.02),
        html: `<div class="lbl-body big"><b>${esc(placeName(node))}</b>${nativeName(node) ? `<span class="nat">${esc(nativeName(node))}</span>` : ''}<span>${level === 'pieces' ? `${tiles} ${t('kindPieces').toLowerCase()}` : t('tapAgainCountry')}</span></div>`,
        cls: 'callout',
        lead: 46,
      });
    }
  }

  refreshPins() {
    const L = this.labels;
    const keep = new Set();
    for (const [key] of account.places()) {
      const node = this.atlas.byKey.get(key) || getUnit(key);
      if (!node || node.kind === 'world') continue;
      keep.add('pin:' + key);
      L.set('pin:' + key, {
        anchor: (out) => this.globe.anchor(node, out, 0.006),
        html: `<div class="pin" title="Your jar for ${esc(node.name)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2h6v2H5zM4 5h8l1 2v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7z"/></svg>${jarCount(key)}</div>`,
        cls: 'pinned',
        onClick: () => { this.panel.tab = 'jar'; if (node.kind === 'unit') this.selectUnit(node); else this.go(node); },
      });
    }
    for (const id of [...L.items.keys()]) if (id.startsWith('pin:') && !keep.has(id)) L.remove(id);
  }

  // ------------------------------------------------------------ dock
  bindDock() {
    const hoverEl = $('#hoverAmt');
    const setHover = (v) => {
      this.globe.hoverAmt = v / 100;
      this.globe.hoverLift = (v / 100) * 0.05;
      hoverEl.value = v;
      $('#hoverVal').textContent = v + '%';
    };
    try { const saved = localStorage.getItem('jar.hover'); if (saved !== null) setHover(+saved); } catch { /* ignore */ }
    hoverEl.addEventListener('input', () => {
      setHover(+hoverEl.value);
      try { localStorage.setItem('jar.hover', hoverEl.value); } catch { /* ignore */ }
    });
    const slider = $('#explode');
    slider.addEventListener('input', () => {
      this.explode = slider.value / 100;
      $('#explodeVal').textContent = slider.value + '%';
      if (this.focus.level === 'parts' || this.focus.level === 'unit') this.showAdmin(this.focus.node, this.focus.level, { fly: false });
      else if (this.focus.level !== 'world') {
        this.focus.explode = this.explode;
        this.globe.setFocus(this.focus, { fly: false });
      }
    });
    $('#dock').addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'world') { if (this.mode === 'game') this.games.stop(); this.go(this.atlas.world); }
      else if (act === 'cutaway') this.setCutaway(!this.cutawayOn);
      else if (act === 'weather') this.setWeather(!this.weatherOn);
      else if (act === 'games') this.openGames();
      else if (act === 'jar') this.openJar();
      else if (act === 'news') this.openTab('news');
      else if (act === 'lang') this.toggleLangMenu();
      else if (act === 'quality') this.toggleQualityMenu();
      else if (act === 'sats') this.toggleSatMenu();
      else if (act === 'night') this.setNight(!this.nightOn);
      else if (act === 'facts') this.openTab('facts');
      else if (act === 'dockmin') this.setDockMin(!this.dockMin);
    });
    let min = false;
    try { min = localStorage.getItem('jar.dockmin') === '1'; } catch { /* ignore */ }
    this.setDockMin(min, false);
    $('#crumbs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-key]');
      if (!b) return;
      if (this.mode === 'game') return;
      const key = b.dataset.key;
      if (key.startsWith('pieces:')) return;
      const f = this.focus;
      if ((f.level === 'parts' || f.level === 'unit') && this.atlas.byKey.get(key)?.kind === 'country') return this.go(this.atlas.byKey.get(key), 'country');
      this.goKey(key);
    });
  }

  // ------------------------------------------------------------ satellites
  async loadSats() {
    try {
      this.satData = await loadSatellites();
      this.globe.fleet.setSats(this.satData.sats);
      for (const it of this.globe.fleet.items) {
        if (it.sat.kind !== 'station') continue;
        this.labels.set('sat:' + it.sat.id, {
          anchor: (out) => out.copy(it.pos).multiplyScalar(1.02),
          html: `<div class="lbl-body sattag">${esc(it.sat.name)}</div>`,
          cls: 'tagged sat',
          onClick: () => this.selectSat(it),
        });
      }
    } catch (err) {
      console.warn('Satellites unavailable', err);
    }
  }

  selectSat(item) {
    if (!item || this.mode !== 'explore') return;
    this.globe.fleet.select(item);
    this.satCard.show(item);
    if (!this.globe.riding && item.info) {
      const dir = item.pos.clone().normalize();
      this.globe.flyTo(dir, Math.max(2.4, item.pos.length() * 2.1), 1.3);
    }
  }

  closeSat() {
    if (this.globe.riding) this.toggleRide();
    this.globe.fleet.select(null);
    this.satCard.hide();
  }

  toggleRide() {
    const item = this.satCard.item;
    if (this.globe.riding) {
      this.globe.stopRide();
      this.rideGuide.stop();
      document.body.classList.remove('riding');
    } else if (item) {
      if (this.panel.node) { this.panel.hide(); this.globe.setInset(0, 0); }
      if (this.cutawayOn) this.setCutaway(false);
      this.globe.startRide(item);
      (this.rideGuide ||= new RideGuide(this)).start();
      document.body.classList.add('riding');
      this.toast(`Riding with ${item.sat.name}. Try 60× time to watch day turn to night. Esc to get off.`);
    }
    this.satCard.render();
  }

  /** Folds the bottom toolbar down to a single small button (and back). */
  setDockMin(on, save = true) {
    this.dockMin = on;
    document.body.classList.toggle('dock-min', on);
    const b = document.querySelector('[data-act="dockmin"]');
    if (b) {
      b.setAttribute('aria-expanded', String(!on));
      b.title = on ? 'Show the toolbar (B)' : 'Hide the toolbar (B)';
      b.querySelector('[data-docklabel]').textContent = t(on ? 'tools' : 'hideBar');
    }
    if (on) { document.getElementById('langmenu').hidden = true; document.getElementById('qmenu').hidden = true; this.closeSatMenu(); }
    if (save) try { localStorage.setItem('jar.dockmin', on ? '1' : '0'); } catch { /* ignore */ }
  }

  setNight(on) {
    this.nightOn = on;
    terrainUniforms.uNightOn.value = on ? 1 : 0;
    document.querySelector('[data-act="night"]')?.classList.toggle('on', on);
  }

  /** Opens a panel tab for whatever is in focus — at world level, for the whole planet. */
  openTab(tab) {
    if (this.mode === 'game') return;
    if (this.cutawayOn) this.setCutaway(false);
    this.panel.tab = tab;
    if (this.focus.level === 'world') {
      this.globe.setInset(...this.panelInset());
      this.panel.show(this.atlas.world, 'world');
    } else this.panel.render();
  }

  setCutaway(on) {
    if (on && this.mode === 'game') return;
    if (on && this.focus.level !== 'world') this.go(this.atlas.world);
    this.cutawayOn = on;
    $('[data-act="cutaway"]').classList.toggle('on', on);
    this.globe.cutaway.set(on);
    this.labels.clear('core:');
    if (on) {
      const anchors = this.globe.cutaway;
      setTimeout(() => {
        if (!this.cutawayOn) return;
        anchors.labelAnchors().forEach((a, i) => {
          this.labels.set('core:' + i, {
            anchor: (out) => out.copy(anchors.labelAnchors()[i].pos),
            html: `<div class="lbl-body core"><b>${a.layer.name}</b><span>${a.layer.from.toLocaleString('en-US')}–${a.layer.to.toLocaleString('en-US')} km · ${a.layer.temp}</span><span>${a.layer.state}</span></div>`,
            cls: 'corelbl',
            always: true,
          });
        });
      }, 900);
      this.toast(`Cut open: ${LAYERS.length} layers, real depths. Tap Core again to close.`);
    }
  }

  setWeather(on) {
    this.weatherOn = on;
    $('[data-act="weather"]').classList.toggle('on', on);
    this.globe.weather.show(on);
    $('#wxlegend').classList.toggle('on', on);
    if (on && !this.weatherReady) this.toast(this.weatherError ? 'Live weather could not be loaded.' : 'Loading live weather for every capital…');
  }

  renderWeatherLegend() {
    const list = [...this.weather.values()].filter((w) => Number.isFinite(w.temp)).sort((a, b) => b.temp - a.temp);
    if (!list.length) return;
    const row = (w) => `<li><span class="tchip" style="--t:#${tempColor(w.temp).getHexString()}">${deg(w.temp)}</span>${esc(w.name)} <span class="muted">${esc(w.place)}</span></li>`;
    $('#wxlegend').innerHTML = `
      <div class="kicker">Live · ${list.length} capitals · Open-Meteo</div>
      <div class="ramp"><span>−25°</span><i></i><span>36°</span></div>
      <div class="wx-cols"><div><h5>Hottest now</h5><ul>${list.slice(0, 4).map(row).join('')}</ul></div>
      <div><h5>Coldest now</h5><ul>${list.slice(-4).reverse().map(row).join('')}</ul></div></div>`;
  }

  // ------------------------------------------------------------ games
  enterGame() {
    this.mode = 'game';
    if (this.cutawayOn) this.setCutaway(false);
    this.panel.hide();
    this.labels.clear('focus:');
    this.focus = { level: 'world', node: this.atlas.world, explode: this.explode };
    this.globe.setInset(...this.panelInset());
    this.renderCrumbs();
    document.body.classList.add('gaming');
  }

  exitGame() {
    this.mode = 'explore';
    document.body.classList.remove('gaming');
    this.go(this.atlas.world);
  }

  openGames() {
    this.modal(this.games.menuHTML(), (e) => {
      const b = e.target.closest('[data-game]');
      if (b) { this.closeModal(); this.games.start(b.dataset.game); }
    });
  }

  openJar() {
    const places = account.places().map(([key, p]) => [key, p, this.atlas.byKey.get(key) || getUnit(key) || (key.startsWith('unit:') ? { kind: 'unit', name: p.name, key } : null)]).filter(([, , n]) => n);
    places.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
    const where = account.mode === 'cloud' ? `Synced to ${esc(account.user.name)}'s account` : 'Saved in this browser';
    this.modal(`
      <h2>${t('myJar')}</h2>
      <p class="muted">${where}. Every region, subregion and country has its own jar of notes and lists.</p>
      ${places.length ? `<div class="rows">${places.map(([key, p, n]) => `
        <button class="row" data-key="${esc(key)}">
          <span class="row-n">${n.kind === 'country' ? `<span class="em">${n.meta.flag || '·'}</span>` : '<span class="em">◌</span>'}${esc(n.name)} <span class="muted">${n.kind}</span></span>
          <span class="row-v">${p.lists.length} lists · ${p.notes.length} notes</span>
        </button>`).join('')}</div>`
        : '<p>Your jar is empty. Open any place, pick the <b>Jar</b> tab, and start a list — friends who live there, places to see, food to try.</p>'}
      <div class="scores"><h4>Best scores</h4>${['food', 'flags', 'duel'].map((g, i) => `<span>${['Food Guesser', 'Flag Hunt', 'Weather Duel streak'][i]} <b>${account.best(g).toLocaleString('en-US')}</b></span>`).join('')}</div>`,
    (e) => {
      const b = e.target.closest('[data-key]');
      if (b) { this.closeModal(); this.panel.tab = 'jar'; this.goKey(b.dataset.key); }
    });
  }

  // ------------------------------------------------------------ account
  onAccount(type, detail) {
    if (type === 'auth') { this.renderAuth(); this.refreshPins(); if (this.panel.node) this.panel.render(); }
    else if (type === 'change') this.refreshPins();
    else if (type === 'imported') this.toast(`Moved ${detail} guest ${detail === 1 ? 'place' : 'places'} into your account.`);
    else if (type === 'error') this.toast(detail);
    else if (type === 'saving') $('#auth').classList.toggle('saving', detail);
  }

  renderAuth() {
    const el = $('#auth');
    if (account.user) {
      const u = account.user;
      el.innerHTML = `<button class="me" data-auth="menu">${u.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer" />` : `<span class="avatar">${esc(u.name[0] || '?')}</span>`}<span class="me-n">${esc(u.name.split(' ')[0])}</span></button>`;
    } else {
      el.innerHTML = `<button class="btn sm" data-auth="signin">${t('signIn')}</button>`;
    }
    el.onclick = (e) => {
      const a = e.target.closest('[data-auth]')?.dataset.auth;
      if (a === 'signin') this.openSignIn();
      else if (a === 'menu') {
        this.modal(`<h2>${esc(account.user.name)}</h2><p class="muted">Signed in with ${esc(account.user.provider)}. Your jar syncs to this account.</p>
          <div class="g-actions"><button class="btn" data-auth="out">Sign out</button></div>`, async (ev) => {
          if (ev.target.closest('[data-auth="out"]')) { this.closeModal(); await account.signOut(); this.toast('Signed out. Your jar stays in your account.'); }
        });
      }
    };
  }

  openSignIn() {
    const ready = account.configured;
    this.modal(`
      <h2>Sign in</h2>
      <p class="muted">Keep your jar — lists, notes and best scores — on every device.</p>
      <div class="signin">
        <button class="btn provider" data-provider="google" ${ready ? '' : 'disabled'}>
          <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2A12 12 0 0 1 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
          Continue with Google</button>
        <button class="btn provider" data-provider="github" ${ready ? '' : 'disabled'}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>
          Continue with GitHub</button>
      </div>
      ${ready ? '' : `<p class="note">Sign-in isn't switched on for this copy of the site yet, so your jar is saved in this browser. The site owner adds a Firebase project to turn on Google and GitHub sign-in — see the README.</p>`}`,
    async (e) => {
      const b = e.target.closest('[data-provider]');
      if (!b || b.disabled) return;
      try {
        await account.signIn(b.dataset.provider);
        this.closeModal();
      } catch (err) {
        this.toast(err.message || 'Sign-in failed.');
      }
    });
  }

  // ------------------------------------------------------------ chrome
  renderCrumbs() {
    const { level, node } = this.focus;
    if (this.mode !== 'game' && (level === 'parts' || level === 'unit')) {
      const country = node.kind === 'country' ? node : node.country;
      const path = [...pathOf(this.atlas, country), ...(node.kind === 'unit' ? unitPath(node) : [])];
      const parts = path.map((n, i) => `<button class="crumb ${i === path.length - 1 && level === 'unit' ? 'here' : ''}" data-key="${esc(n.key)}">${esc(placeName(n))}</button>`);
      if (level === 'parts') parts.push(`<button class="crumb here" data-key="parts:${esc(node.key)}">${esc(levelName(node.childLevel))}</button>`);
      $('#crumbs').innerHTML = parts.join('<span class="sep">/</span>');
      return;
    }
    const path = this.mode === 'game' ? [this.atlas.world] : pathOf(this.atlas, node);
    const parts = path.map((n, i) => `<button class="crumb ${i === path.length - 1 && level !== 'pieces' ? 'here' : ''}" data-key="${esc(n.key)}">${esc(placeName(n))}</button>`);
    if (level === 'pieces') parts.push(`<button class="crumb here" data-key="pieces:${esc(node.id)}">Pieces</button>`);
    if (this.mode === 'game') parts.push(`<span class="crumb here">${esc(this.games.def?.title || 'Game')}</span>`);
    $('#crumbs').innerHTML = parts.join('<span class="sep">/</span>');
  }

  modal(html, onClick) {
    const m = $('#modal');
    m.innerHTML = `<div class="m-card" role="dialog" aria-modal="true"><button class="icon close" data-close aria-label="Close">×</button>${html}</div>`;
    m.hidden = false;
    this.modalOpen = true;
    requestAnimationFrame(() => m.classList.add('open'));
    m.onclick = (e) => {
      if (e.target === m || e.target.closest('[data-close]')) return this.closeModal();
      onClick?.(e);
    };
  }

  closeModal() {
    const m = $('#modal');
    m.classList.remove('open');
    this.modalOpen = false;
    setTimeout(() => { if (!this.modalOpen) m.hidden = true; }, 250);
  }

  toast(text) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    $('#toasts').appendChild(t);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, 3600);
  }

  bindKeys() {
    window.addEventListener('keydown', (e) => {
      const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
      if (e.key === 'Escape') {
        if (this.modalOpen) return this.closeModal();
        if (!document.getElementById('satmenu').hidden) return this.closeSatMenu();
        if (this.globe.riding) return this.toggleRide();
        if (this.satCard.item) return this.closeSat();
        if (typing) return document.activeElement.blur();
        if (this.cutawayOn) return this.setCutaway(false);
        if (this.mode === 'game') return this.games.stop();
        return this.up();
      }
      if (typing || e.metaKey || e.ctrlKey) return;
      if (e.key === 'w') this.setWeather(!this.weatherOn);
      else if (e.key === 'c') this.setCutaway(!this.cutawayOn);
      else if (e.key === 'g') this.openGames();
      else if (e.key === 'j') this.openJar();
      else if (e.key === 'n') this.openTab('news');
      else if (e.key === 'i') this.selectSat(this.globe.fleet.items.find((x) => x.sat.id === 25544));
      else if (e.key === 'd') this.setNight(!this.nightOn);
      else if (e.key === 'f') this.openTab('facts');
      else if (e.key === 'b') this.setDockMin(!this.dockMin);
    });
    window.addEventListener('resize', () => {
      if (this.focus.level !== 'world' || this.mode === 'game') this.globe.setInset(...this.panelInset());
    });
  }
}

// The Earth's imagery and elevation shape the land blocks, so load them before building.
loadTerrain()
  .catch((err) => {
    console.error(err);
    return { elevKm: () => 0, waterAt: () => true };
  })
  .then((terrain) => {
    const app = new App(terrain);
    window.__jar = app;
    app.boot();
  });
