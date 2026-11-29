import { geoContains } from 'd3-geo';
import { periodMin } from '../services/sats.js';
import { sim } from '../util/simclock.js';
import { esc, timeAgo } from './format.js';
import { t, placeName } from '../i18n/index.js';
import { oceanAt } from '../services/facts.js';

const KIND = { station: 'Crewed station', telescope: 'Space telescope', weather: 'Weather satellite', earth: 'Earth observer', navigation: 'Navigation satellite' };

/** Live card for a selected satellite: where it is over, how high and fast, and the ride-along controls. */
export class SatCard {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('satcard');
    this.item = null;
    this.el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-sa]')?.dataset.sa;
      if (!a) return;
      if (a === 'close') app.closeSat();
      else if (a === 'ride') app.toggleRide();
      else if (a.startsWith('warp')) { sim.setWarp(+a.slice(4)); this.render(); }
    });
    setInterval(() => this.update(), 250);
  }

  show(item) {
    this.item = item;
    this.el.hidden = false;
    requestAnimationFrame(() => this.el.classList.add('open'));
    this.render();
  }

  hide() {
    this.item = null;
    this.el.classList.remove('open');
    setTimeout(() => { if (!this.item) this.el.hidden = true; }, 300);
  }

  over(info) {
    const pt = [info.lng, info.lat];
    const c = this.app.atlas.countries.find((x) => geoContains(x.feature, pt));
    return c ? placeName(c) : 'the ' + oceanAt(info.lat, info.lng);
  }

  render() {
    const it = this.item;
    if (!it) return;
    const s = it.sat;
    const riding = !!this.app.globe.riding;
    const data = this.app.satData;
    this.el.innerHTML = `
      <header class="sc-head">
        <div><div class="kicker">${KIND[s.kind] || 'Satellite'} · NORAD ${s.id}</div><h3>${esc(s.name)}</h3><div class="sub">${esc(s.full)}</div></div>
        <button class="icon close" data-sa="close" aria-label="Close">×</button>
      </header>
      <p class="sc-now">${t('nowOver')} <b data-over>…</b></p>
      <div class="grid">
        <div class="ro"><div class="ro-l">${t('altitude')}</div><div class="ro-v" data-alt>—</div></div>
        <div class="ro"><div class="ro-l">${t('speed')}</div><div class="ro-v" data-speed>—</div></div>
        <div class="ro"><div class="ro-l">${t('oneOrbit')}</div><div class="ro-v">${Math.round(periodMin(s))} min</div></div>
        <div class="ro"><div class="ro-l">${t('inclination')}</div><div class="ro-v">${((s.rec.inclo * 180) / Math.PI).toFixed(1)}°</div></div>
      </div>
      <p class="sc-note">${esc(s.note)} · <span data-ll></span></p>
      <div class="g-actions">
        <button class="btn ${riding ? '' : 'accent'}" data-sa="ride">${riding ? t('stopRiding') : t('rideAlong')}</button>
      </div>
      ${riding ? `<div class="sc-cam"><div class="sc-cam-img"><img data-cam alt="Real satellite camera view of the ground ahead" /><i class="sc-cross"></i></div><span class="kicker" data-camlabel>Fetching real camera imagery…</span></div>` : ''}
      <div class="sc-warp"><span class="kicker">${t('time')}</span>${[1, 60, 600].map((w) => `<button class="chip ${sim.warp === w ? 'on' : ''}" data-sa="warp${w}">${w === 1 ? t('live') : w + '×'}</button>`).join('')}</div>
      <p class="src">Orbit from ${esc(data?.source || 'CelesTrak')} elements${data?.updated ? `, ${timeAgo(Date.parse(data.updated))}` : ''} · SGP4 via satellite.js</p>`;
    this.update();
  }

  update() {
    const it = this.item;
    if (!it || !it.info) return;
    const $ = (k) => this.el.querySelector(`[data-${k}]`);
    if (!$('over')) return;
    const p = it.info;
    $('over').textContent = this.over(p);
    $('alt').textContent = Math.round(p.alt).toLocaleString('en-US') + ' km';
    $('speed').textContent = Math.round(p.speed * 3600).toLocaleString('en-US') + ' km/h';
    $('ll').textContent = `${Math.abs(p.lat).toFixed(2)}°${p.lat >= 0 ? 'N' : 'S'} ${Math.abs(p.lng).toFixed(2)}°${p.lng >= 0 ? 'E' : 'W'}`;
    const cam = this.app.globe.groundcam.current;
    const img = $('cam');
    if (img && cam && img.dataset.src !== cam.url) {
      img.src = cam.url;
      img.dataset.src = cam.url;
      $('camlabel').textContent = `Real imagery · ${cam.label} · ${cam.date} · NASA GIBS`;
    }
  }
}
