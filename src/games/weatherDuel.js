import { esc, deg } from '../ui/format.js';
import { t } from '../i18n/index.js';
import { describe } from '../services/weather.js';
import { frameCountries, shell, shuffle } from './common.js';

/** Two capitals rise out of the globe. Which one is warmer right now? */
export const weatherDuel = {
  id: 'duel',
  titleKey: 'duelTitle',
  title: 'Weather Duel',
  blurb: 'Two capitals lift off the globe. Pick the one that is warmer right now, using live Open-Meteo data. Keep the streak going.',
  icon: '🌡',
  needsWeather: true,
  create: (ctx) => new DuelGame(ctx),
};

class DuelGame {
  constructor(ctx) { this.ctx = ctx; }

  start() { this.streak = 0; this.next(); }

  pair() {
    const { ctx } = this;
    const pool = shuffle(ctx.atlas.countries.filter((c) => c.area > 20000 && Number.isFinite(ctx.weatherFor(c)?.temp)));
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < Math.min(pool.length, i + 30); j++) {
        const a = pool[i], b = pool[j];
        const ang = a.dir.angleTo(b.dir);
        const dt = Math.abs(ctx.weatherFor(a).temp - ctx.weatherFor(b).temp);
        if (ang > 0.35 && ang < 2.0 && dt >= 3) return [a, b];
      }
    }
    return null;
  }

  next() {
    const { ctx } = this;
    ctx.reset();
    const p = this.pair();
    if (!p) { this.phase = 'nodata'; this.draw(); return; }
    this.options = p;
    this.phase = 'guess';
    p.forEach((c, i) => {
      ctx.globe.mark(c, 'option');
      ctx.label('opt' + i, c, `<b>${'AB'[i]} · ${esc(c.meta.capital || c.name)}</b><span>${esc(c.name)}</span>`);
    });
    frameCountries(ctx.globe, p);
    this.draw();
  }

  draw() {
    let body = '';
    const w = (c) => this.ctx.weatherFor(c);
    if (this.phase === 'nodata') {
      body = `<p>Live weather hasn't loaded yet.</p><button class="btn" data-act="retry">Try again</button>`;
    } else if (this.phase === 'guess') {
      body = `
        <h3>${t('warmer')}</h3>
        <div class="duel">${this.options.map((c, i) => `
          <button class="duel-opt" data-act="pick" data-i="${i}"><span class="duel-k">${'AB'[i]}</span><b>${esc(c.meta.capital || c.name)}</b><span>${c.meta.flag || ''} ${esc(c.name)}</span></button>`).join('')}
        </div>
        <p class="g-tip">Tap a button or the raised country.</p>`;
    } else if (this.phase === 'reveal' || this.phase === 'done') {
      body = `
        <div class="duel">${this.options.map((c, i) => `
          <div class="duel-opt ${c === this.winner ? 'won' : ''} ${c === this.picked ? 'picked' : ''}"><span class="duel-k">${'AB'[i]}</span><b>${deg(w(c).temp)} ${describe(w(c).code)[1]}</b><span>${esc(c.meta.capital || c.name)}</span></div>`).join('')}
        </div>
        <div class="g-result ${this.correct ? 'win' : ''}">${this.correct ? 'Correct — streak ' + this.streak : 'Not this time'}</div>
        ${this.phase === 'done'
          ? `<p>${this.newBest ? '<b class="accent-t">New best streak!</b>' : `Best streak: ${this.ctx.best(weatherDuel.id)}`}</p>
             <div class="g-actions"><button class="btn accent" data-act="again">${t('playAgain')}</button><button class="btn ghost" data-act="quit">${t('backGlobe')}</button></div>`
          : `<div class="g-actions"><button class="btn accent" data-act="next">Next duel</button></div>`}`;
    }
    this.ctx.render(shell({ title: t('duelTitle'), score: this.streak, best: this.ctx.best(weatherDuel.id), body }));
  }

  onAction(act, el) {
    if (act === 'pick') this.choose(this.options[+el.dataset.i]);
    else if (act === 'next') this.next();
    else if (act === 'again' || act === 'retry') this.start();
  }

  onCountry(c) { if (this.phase === 'guess' && this.options.includes(c)) this.choose(c); }

  choose(c) {
    if (this.phase !== 'guess') return;
    const { ctx } = this;
    const [a, b] = this.options;
    this.winner = ctx.weatherFor(a).temp >= ctx.weatherFor(b).temp ? a : b;
    this.picked = c;
    this.correct = c === this.winner;
    this.options.forEach((o, i) => {
      const w = ctx.weatherFor(o);
      ctx.globe.mark(o, o === this.winner ? 'answer' : 'guess');
      ctx.label('opt' + i, o, `<b>${deg(w.temp)} ${describe(w.code)[1]}</b><span>${esc(o.meta.capital || o.name)}</span>`);
    });
    if (this.correct) { this.streak++; this.phase = 'reveal'; }
    else { this.phase = 'done'; this.newBest = ctx.submit(weatherDuel.id, this.streak); }
    this.draw();
  }

  stop() {}
}
