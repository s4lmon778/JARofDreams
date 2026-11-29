import { compact, esc } from './format.js';
import { t, placeName, nativeName } from '../i18n/index.js';
import { population } from '../data/geo.js';
import { describe } from '../services/weather.js';
import { headlineFor } from '../services/news.js';
import { computedFacts } from '../services/facts.js';

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);

const IDLE_WORLD = 12;   // seconds of quiet before the tour takes over at world level
const IDLE_DEEP = 60;    // ... when the visitor left the globe torn down
const HOLD = 5.5;        // seconds a torn-down region holds on screen

/**
 * The idle teardown: the globe spins, satellites bounce between countries,
 * and every few seconds one region lifts out and shows its numbers.
 * Any click, drag, wheel or key hands control straight back.
 */
export class Tour {
  constructor(app) {
    this.app = app;
    this.running = false;
    this.quiet = 0;
    this.beat = 0;
    this.phase = 'spin';
    this.pill = document.getElementById('tourpill');
    app.globe.satellites.onLand((c) => this.onLand(c));
    app.globe.on('frame', (dt) => this.update(dt));
    const poke = () => this.poke();
    for (const ev of ['pointerdown', 'wheel', 'keydown', 'touchstart']) window.addEventListener(ev, poke, { passive: true, capture: true });
  }

  poke() {
    this.quiet = 0;
    if (this.running) this.stop();
  }

  canRun() {
    const app = this.app;
    if (app.mode !== 'explore' || app.modalOpen || app.cutawayOn || app.panel.node || app.satCard?.item || app.globe.riding) return false;
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return false;
    return this.quiet > (app.focus.level === 'world' ? IDLE_WORLD : IDLE_DEEP);
  }

  start() {
    this.running = true;
    const app = this.app;
    if (app.focus.level !== 'world') app.go(app.atlas.world);
    app.globe.controls.autoRotate = true;
    app.globe.satellites.setActive(true);
    this.pill.classList.add('on');
    this.phase = 'spin';
    this.beat = 0;
    this.recent = [];
  }

  stop() {
    this.running = false;
    const app = this.app;
    app.globe.controls.autoRotate = false;
    app.globe.satellites.setActive(false);
    this.pill.classList.remove('on');
    app.labels.clear('tour:');
    app.labels.clear('land:');
    // Hand back exactly the state the visitor owns.
    if (this.phase === 'region') app.globe.setFocus(app.focus, { fly: false });
    this.phase = 'spin';
  }

  update(dt) {
    if (!this.running) {
      this.quiet += dt;
      if (this.canRun()) this.start();
      return;
    }
    this.beat += dt;
    if (this.phase === 'spin' && this.beat > 8) this.tearDown();
    else if (this.phase === 'region' && this.beat > HOLD) this.reassemble();
  }

  tearDown() {
    const app = this.app;
    const groups = [...app.atlas.regions, ...app.atlas.subregions].filter((g) => g.members.length > 2 && g.name !== 'Antarctic' && !this.recent.includes(g));
    const camDir = app.globe.camera.position.clone().normalize();
    // Prefer what is already facing the camera, so the teardown reads without a long flight.
    groups.sort((a, b) => b.dir.dot(camDir) - a.dir.dot(camDir));
    const g = groups[(Math.random() * Math.min(5, groups.length)) | 0];
    if (!g) return;
    this.recent = [g, ...this.recent].slice(0, 6);
    app.globe.controls.autoRotate = false;
    app.globe.setFocus({ level: g.kind, node: g, explode: 0.75 }, { dur: 1.6 });
    app.labels.set('tour:group', {
      anchor: (out) => app.globe.anchor(g, out, 0.09),
      html: `<div class="lbl-body big"><b>${esc(placeName(g))}</b><span>${t('nCountries', { n: g.members.length })} · ${t('nPeople', { n: compact(population(g)) })}</span>${this.factLine(g)}</div>`,
      cls: 'callout',
      lead: 38,
    });
    this.phase = 'region';
    this.beat = 0;
  }

  reassemble() {
    const app = this.app;
    app.labels.remove('tour:group');
    app.globe.setFocus({ level: 'world', node: app.atlas.world, explode: 0.5 }, { dur: 1.6 });
    setTimeout(() => { if (this.running) app.globe.controls.autoRotate = true; }, 1600);
    this.phase = 'spin';
    this.beat = 0;
  }

  onLand(c) {
    if (!this.running) return;
    const app = this.app;
    app.globe.pulse(c);
    const w = app.weatherFor(c);
    const wx = w && Number.isFinite(w.temp) ? ` · ${Math.round(w.temp)}° ${describe(w.code)[1]}` : '';
    const h = headlineFor(c);
    app.labels.set('land:' + c.key, {
      anchor: (out) => app.globe.anchor(c, out, 0.03),
      html: `<div class="lbl-body"><b>${esc(placeName(c))}</b>${nativeName(c) ? ` <span class="nat-i">${esc(nativeName(c))}</span>` : ''}${wx}${h ? `<span class="hl">${esc(clip(h.title, 70))} <i>${esc(h.src.name)}</i></span>` : ''}</div>`,
      cls: 'flash',
      lead: 22,
      ttl: h ? 3800 : 2600,
    });
  }

  /** One fun fact for a torn-down region, measured from the globe. */
  factLine(g) {
    const app = this.app;
    const facts = computedFacts(g, { atlas: app.atlas, weatherFor: (c) => app.weatherFor(c) });
    const f = facts[(Math.random() * facts.length) | 0];
    return f ? `<span class="fl">${esc(clip(f.text, 90))}</span>` : '';
  }
}
