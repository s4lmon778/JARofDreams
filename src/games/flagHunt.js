import { esc, km, flagUrl } from '../ui/format.js';
import { t } from '../i18n/index.js';
import { between, frameCountries, shell, shuffle } from './common.js';

const ROUNDS = 8;
const SECONDS = 20;

/** A flag appears; find its country on the globe before the clock runs out. */
export const flagHunt = {
  id: 'flags',
  titleKey: 'flagTitle',
  title: 'Flag Hunt',
  blurb: 'Eight flags, twenty seconds each. Find the country on the globe — speed earns a bonus.',
  icon: '🏳',
  create: (ctx) => new FlagGame(ctx),
};

class FlagGame {
  constructor(ctx) {
    this.ctx = ctx;
    this.pool = shuffle(ctx.atlas.countries.filter((c) => c.meta.cca2 && c.area > 25000));
  }

  start() { this.round = 0; this.total = 0; this.next(); }

  next() {
    this.ctx.reset();
    this.round++;
    this.answer = this.pool[(this.round - 1) % this.pool.length];
    this.phase = 'guess';
    this.regionHint = false;
    this.deadline = performance.now() + SECONDS * 1000;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 200);
    this.draw();
  }

  tick() {
    if (this.phase !== 'guess') return;
    const left = Math.max(0, (this.deadline - performance.now()) / 1000);
    const bar = document.querySelector('[data-timer]');
    if (bar) bar.style.transform = `scaleX(${left / SECONDS})`;
    const t = document.querySelector('[data-timer-text]');
    if (t) t.textContent = Math.ceil(left) + 's';
    if (left <= 0) this.resolve(null);
  }

  draw() {
    const a = this.answer;
    let body = '';
    if (this.phase === 'guess') {
      body = `
        <div class="g-flag"><img src="${flagUrl(a.meta.cca2, 320)}" alt="A flag to find" /></div>
        <div class="g-timer"><i data-timer></i><span data-timer-text>${SECONDS}s</span></div>
        <h3>${t('whichFlag')}</h3>
        ${this.regionHint ? `<p class="g-hint"><b>Region:</b> ${esc(a.region)}</p>` : `<div class="g-actions"><button class="btn ghost sm" data-act="hint">Show region −100</button></div>`}
        <p class="g-tip">Tap the country on the globe.</p>`;
    } else if (this.phase === 'reveal') {
      const r = this.result;
      body = `
        <div class="g-flag"><img src="${flagUrl(a.meta.cca2, 320)}" alt="Flag of ${esc(a.name)}" /></div>
        <h3>${a.meta.flag || ''} ${esc(a.name)}</h3>
        <div class="g-result ${r.exact ? 'win' : ''}">
          ${r.exact ? `Found it with ${r.left.toFixed(1)}s left` : r.guess ? `You picked ${esc(r.guess.name)} — ${km(r.km)} away` : 'Out of time'}
          <b>+${r.points}</b>
        </div>
        <div class="g-actions"><button class="btn accent" data-act="next">${this.round >= ROUNDS ? 'See total' : 'Next flag'}</button></div>`;
    } else {
      body = `
        <h3>${this.total.toLocaleString('en-US')} points</h3>
        <p>${this.newBest ? '<b class="accent-t">New best score!</b>' : `Best: ${this.ctx.best(flagHunt.id).toLocaleString('en-US')}`}</p>
        <div class="g-actions"><button class="btn accent" data-act="again">${t('playAgain')}</button><button class="btn ghost" data-act="quit">${t('backGlobe')}</button></div>`;
    }
    this.ctx.render(shell({ title: t('flagTitle'), round: this.round, rounds: this.phase === 'done' ? 0 : ROUNDS, score: this.total, best: this.ctx.best(flagHunt.id), body }));
    this.tick();
  }

  onAction(act) {
    if (act === 'hint' && this.phase === 'guess') {
      this.regionHint = true;
      this.ctx.globe.setFocus({ level: 'region', node: this.ctx.atlas.regionOf(this.answer), explode: 0.3 });
      this.draw();
    } else if (act === 'next') {
      if (this.round >= ROUNDS) this.finish(); else this.next();
    } else if (act === 'again') {
      this.pool = shuffle(this.pool);
      this.start();
    }
  }

  onCountry(c) { if (this.phase === 'guess') this.resolve(c); }

  resolve(c) {
    const { ctx } = this;
    const left = Math.max(0, (this.deadline - performance.now()) / 1000);
    const exact = c === this.answer;
    const dist = c ? between(c, this.answer) : 0;
    let points = exact ? 500 + Math.round(left * 25) : c ? Math.round(300 * Math.exp(-dist / 1500)) : 0;
    if (this.regionHint) points = Math.max(0, points - 100);
    this.total += points;
    this.result = { guess: c, exact, km: dist, points, left };
    this.phase = 'reveal';
    clearInterval(this.timer);
    ctx.globe.setFocus({ level: 'world', node: ctx.atlas.world }, { fly: false });
    ctx.globe.mark(this.answer, 'answer');
    if (c && !exact) {
      ctx.globe.mark(c, 'guess');
      ctx.globe.satellites.drawLink(c.dir, this.answer.dir);
    }
    ctx.label('answer', this.answer, `<b>${esc(this.answer.name)}</b>`);
    frameCountries(ctx.globe, c && !exact ? [c, this.answer] : [this.answer]);
    this.draw();
  }

  finish() {
    this.ctx.reset();
    this.newBest = this.ctx.submit(flagHunt.id, this.total);
    this.phase = 'done';
    this.draw();
  }

  stop() { clearInterval(this.timer); }
}
