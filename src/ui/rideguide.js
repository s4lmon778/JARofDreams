import { geoContains } from 'd3-geo';
import { ll2v, v2ll } from '../data/geo.js';
import { esc, flagUrl } from './format.js';

// Flag emoji don't render on Windows, so use small flag images.
const flag = (c) => (c?.meta?.cca2 ? `<img class="ride-flag" src="${flagUrl(c.meta.cca2, 40)}" alt="" />` : '');
import { placeName, nativeName, loadCities, cityName, cityNative, loadUnitLabels } from '../i18n/index.js';
import { childrenOf } from '../services/admin.js';
import { oceanAt } from '../services/facts.js';
import { sim } from '../util/simclock.js';

const RAD = Math.PI / 180;
const MAX_CITIES = 7;
const CITY_RANGE = 28 * RAD; // what the ride camera can see, ahead to the horizon
const PROVINCE_DWELL = 1500; // ms over a country before its provinces are loaded

/**
 * Labels for a satellite ride: a card saying what the satellite is passing over right now
 * (country and province, with local names) and what's next on the track, plus tags on the
 * bigger cities in view. (The station flies high above the ground in this view, so the spot
 * straight below it is off the bottom of the screen: the card sits at the top instead.)
 */
export class RideGuide {
  constructor(app) {
    this.app = app;
    this.cities = null;
    this.shown = new Set();
    this.provinces = new Map(); // country id -> units | 'loading' | null
  }

  start() {
    this.stop();
    if (!this.hud) {
      this.hud = document.createElement('div');
      this.hud.className = 'ridehud';
      this.hud.setAttribute('aria-live', 'polite');
      document.body.appendChild(this.hud);
    }
    this.hud.hidden = false;
    loadCities().then((c) => { this.cities = c; });
    this.timer = setInterval(() => this.tick(), 400);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.app.labels.clear('ride:');
    this.shown.clear();
    this.under = null;
    if (this.hud) { this.hud.hidden = true; this.hud.innerHTML = ''; }
  }

  tick() {
    const g = this.app.globe;
    const it = g.fleet.follow;
    if (!g.riding || !it?.info) return;
    const { lat, lng } = it.info;
    this.ground = { lat, lng };
    this.updateUnder(lat, lng, it);
    this.updateCities(lat, lng, it);
  }

  /** The card: "Now over · Niger › Agadez", then the next country along the track. */
  updateUnder(lat, lng, it) {
    const g = this.app.globe;
    const view = g.viewAt(lat, lng);
    const country = view?.c || null;
    let unit = null;
    if (country) {
      if (this.under?.country !== country) this.since = performance.now();
      const units = this.provinces.get(country.id);
      if (Array.isArray(units)) unit = units.find((u) => geoContains(u.feature, [lng, lat])) || null;
      else if (units === undefined && performance.now() - this.since > PROVINCE_DWELL) this.loadProvinces(country);
    }
    const next = this.nextAlong(lat, lng, it, country);
    const key = country ? `${country.id}:${unit?.key || ''}` : 'sea:' + oceanAt(lat, lng);
    const nextKey = next ? next.name + Math.round(next.min / 2) : '';
    if (this.under?.key === key && this.under.nextKey === nextKey && !this.namesChanged) return;
    this.namesChanged = false;
    const changed = this.under?.key !== key;
    this.under = { key, nextKey, country, unit };
    let here;
    if (country) {
      const nat = nativeName(country);
      const uNat = unit && nativeName(unit);
      here = `<b>${flag(country)}${esc(placeName(country))}</b>${nat ? `<span class="nat">${esc(nat)}</span>` : ''}
        ${unit ? `<span class="ride-u">› ${esc(placeName(unit))}${uNat ? ` <span class="nat">${esc(uNat)}</span>` : ''}</span>` : ''}`;
    } else {
      here = `<b>🌊 ${esc(oceanAt(lat, lng))}</b>`;
    }
    this.hud.innerHTML = `<div class="ride-card${changed ? ' pop' : ''}">
      <span class="ride-k">Now over</span><div class="ride-here">${here}</div>
      ${next ? `<span class="ride-next">Next: ${next.flag} ${esc(next.name)} · ${next.min < 1 ? 'under a minute' : `~${Math.round(next.min)} min`}</span>` : ''}
    </div>`;
  }

  /**
   * Walk forward along the direction of travel to the next country (or the open sea), and
   * how long until we get there at the current speed and time warp.
   */
  nextAlong(lat, lng, it, current) {
    const g = this.app.globe;
    const here = ll2v(lat, lng, 1);
    const fwd = it.vel.clone().normalize();
    const axis = here.clone().cross(fwd).normalize();
    // Ground track: radians of arc per real second (speed is km/s along the orbit).
    const perSec = ((it.info.speed || 7.66) / (6371 + (it.info.alt || 420))) * (sim.warp || 1);
    const p = here.clone();
    for (let deg = 1; deg <= 40; deg += 1) {
      p.copy(here).applyAxisAngle(axis, deg * RAD);
      const [la, lo] = v2ll(p);
      const v = g.viewAt(la, lo);
      const c = v?.c || null;
      if (c === current) continue;
      const min = (deg * RAD) / perSec / 60;
      if (!c) { if (!current) continue; return { name: oceanAt(la, lo), flag: '🌊', min }; }
      return { name: placeName(c), flag: flag(c), min };
    }
    return null;
  }

  /** Provinces (or states...) for the country we're over: loaded once, names in the background. */
  async loadProvinces(country) {
    this.provinces.set(country.id, 'loading');
    try {
      const units = await childrenOf(country);
      this.provinces.set(country.id, units);
      loadUnitLabels(units).then(() => { this.namesChanged = true; });
    } catch {
      this.provinces.set(country.id, null);
    }
  }

  updateCities(lat, lng, it) {
    if (!this.cities) return;
    const g = this.app.globe;
    const here = ll2v(lat, lng, 1);
    const fwd = it.vel.clone().normalize();
    const picks = [];
    const { w, h } = g.size;
    // Don't put tags under the satellite card on the left.
    const card = document.getElementById('satcard');
    const left = card && !card.hidden ? card.getBoundingClientRect().right + 20 : 40;
    const tmp = this.tmp ||= ll2v(0, 0, 1);
    for (const c of this.cities) {
      const v = (c.v ||= ll2v(c.a, c.o, 1));
      const ang = Math.acos(Math.min(1, here.dot(v)));
      if (ang > CITY_RANGE) continue;
      // Only what the camera can actually see (with a margin for labels near the edge).
      const s = g.toScreen(tmp.copy(v).multiplyScalar(g.topR(c.o, c.a)));
      if (!s.visible || s.x < left || s.x > w - 40 || s.y < 40 || s.y > h - 90) continue;
      // Ahead counts more than behind; big cities more than small.
      const ahead = v.clone().sub(here).dot(fwd) > 0 ? 1 : 0.35;
      picks.push([c, (Math.log10(c.p + 1) * ahead) / (1 + ang / (4 * RAD))]);
    }
    picks.sort((a, b) => b[1] - a[1]);
    const want = new Set();
    for (const [c] of picks.slice(0, MAX_CITIES)) {
      const id = `ride:city:${c.n}:${c.c}`;
      want.add(id);
      if (this.shown.has(id)) continue;
      const country = this.app.atlas.country(c.c);
      const nat = cityNative(c, country);
      this.app.labels.set(id, {
        anchor: (out) => ll2v(c.a, c.o, g.topR(c.o, c.a) + 0.001, out),
        html: `<div class="lbl-body tag city">${c.k ? '★ ' : ''}<b>${esc(cityName(c))}</b>${nat ? `<span class="nat">${esc(nat)}</span>` : ''}</div>`,
        cls: 'tagged ride',
      });
    }
    for (const id of this.shown) if (!want.has(id)) this.app.labels.remove(id);
    this.shown = want;
  }
}
