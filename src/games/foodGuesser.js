import { randomDish } from '../services/meals.js';
import { esc, km } from '../ui/format.js';
import { t, placeName } from '../i18n/index.js';
import { between, frameCountries, shell } from './common.js';
import { originOf } from '../data/dish-origins.js';
import { distKm, v2ll, ll2v } from '../data/geo.js';

const ROUNDS = 5;
const HINT_COST = { ingredients: 150, region: 250 };

/** A dish appears; tap the country it comes from. Closer guesses score more. */
export const foodGuesser = {
  id: 'food',
  titleKey: 'foodTitle',
  title: 'Food Guesser',
  blurb: 'A real dish from TheMealDB appears. Tap where it comes from — for dishes with a famous home town, tap the town itself.',
  icon: '🍜',
  create: (ctx) => new FoodGame(ctx),
};

class FoodGame {
  constructor(ctx) {
    this.ctx = ctx;
    this.round = 0;
    this.total = 0;
    this.seen = new Set();
  }

  start() { this.next(); }

  async next() {
    const { ctx } = this;
    ctx.reset();
    this.round++;
    this.phase = 'loading';
    this.hints = new Set();
    this.draw();
    try {
      const dish = await randomDish((cca3) => !!ctx.atlas.country(cca3), this.seen, (name, cca3) => !!originOf(name, cca3));
      dish.origin = originOf(dish.name, dish.cca3);
      if (this.stopped) return;
      this.seen.add(dish.id);
      this.dish = dish;
      this.answer = ctx.atlas.country(dish.cca3);
      this.phase = 'guess';
    } catch (err) {
      this.phase = 'error';
      this.error = err.message;
    }
    this.draw();
  }

  draw() {
    const d = this.dish;
    let body = '';
    if (this.phase === 'loading') {
      body = `<div class="g-img skeleton"></div><p class="muted">Cooking up a dish…</p>`;
    } else if (this.phase === 'error') {
      body = `<p>TheMealDB didn't answer (${esc(this.error)}).</p><button class="btn" data-act="retry">Try again</button>`;
    } else if (this.phase === 'guess') {
      body = `
        <img class="g-img" src="${esc(d.thumb)}/medium" alt="A dish to place on the map" />
        <h3>${t('whereDish')}</h3>
        <div class="chips"><span class="chip static">${esc(d.category || 'Dish')}</span>${d.origin ? '<span class="chip static accent">📍 Has a home town — tap right on it</span>' : ''}</div>
        ${this.hints.has('ingredients') ? `<p class="g-hint"><b>Ingredients:</b> ${esc(d.ingredients.slice(0, 8).join(', '))}</p>` : ''}
        ${this.hints.has('region') ? `<p class="g-hint"><b>Region:</b> ${esc(this.answer.region)} — lifted on the globe</p>` : ''}
        <div class="g-actions">
          ${this.hints.has('ingredients') ? '' : `<button class="btn ghost sm" data-act="hint" data-hint="ingredients">Ingredients −${HINT_COST.ingredients}</button>`}
          ${this.hints.has('region') ? '' : `<button class="btn ghost sm" data-act="hint" data-hint="region">Show region −${HINT_COST.region}</button>`}
        </div>
        <p class="g-tip">${t('tapGuess')}</p>`;
    } else if (this.phase === 'reveal') {
      const r = this.result;
      body = `
        <img class="g-img" src="${esc(d.thumb)}/medium" alt="${esc(d.name)}" />
        <h3>${esc(d.name)}</h3>
        <p>${d.origin ? `From <b>${esc(d.origin.place)}</b>, ${esc(d.origin.region)} · ${esc(this.answer.name)}` : `${esc(d.area)} cuisine · <b>${esc(this.answer.name)}</b>`}</p>
        ${d.origin?.note ? `<p class="g-hint">${esc(d.origin.note)}</p>` : ''}
        <div class="g-result ${r.exact ? 'win' : ''}">
          ${r.text}
          <b>+${r.points}</b>
        </div>
        <div class="g-actions"><button class="btn accent" data-act="next">${this.round >= ROUNDS ? 'See total' : 'Next dish'}</button></div>`;
    } else if (this.phase === 'done') {
      body = `
        <h3>${this.total.toLocaleString('en-US')} / ${(ROUNDS * 1000).toLocaleString('en-US')}</h3>
        <p>${this.newBest ? '<b class="accent-t">New best score!</b>' : `Best: ${this.ctx.best(foodGuesser.id).toLocaleString('en-US')}`}</p>
        <div class="g-actions"><button class="btn accent" data-act="again">${t('playAgain')}</button><button class="btn ghost" data-act="quit">${t('backGlobe')}</button></div>`;
    }
    this.ctx.render(shell({
      title: t('foodTitle'), round: Math.min(this.round, ROUNDS), rounds: this.phase === 'done' ? 0 : ROUNDS,
      score: this.total, best: this.ctx.best(foodGuesser.id), body,
    }));
  }

  onAction(act, el) {
    if (act === 'retry') { this.round--; this.next(); }
    else if (act === 'hint' && this.phase === 'guess') {
      const h = el.dataset.hint;
      this.hints.add(h);
      if (h === 'region') {
        const region = this.ctx.atlas.regionOf(this.answer);
        this.ctx.globe.setFocus({ level: 'region', node: region, explode: 0.3 });
      }
      this.draw();
    } else if (act === 'next') {
      if (this.round >= ROUNDS) this.finish();
      else this.next();
    } else if (act === 'again') {
      this.round = 0; this.total = 0; this.next();
    }
  }

  onCountry(c, point) {
    if (this.phase !== 'guess') return;
    const { ctx } = this;
    const o = this.dish.origin;
    const cost = [...this.hints].reduce((s, h) => s + HINT_COST[h], 0);
    const sameCountry = c === this.answer;
    let raw, exact, text, tap = null;
    if (o) {
      // Town-level dish: the right country is worth 600, the rest depends on how close the tap
      // was to the town itself (half the bonus within ~170 km).
      const [lat, lng] = point ? v2ll(point) : [c.centroid[1], c.centroid[0]];
      tap = { lat, lng };
      const d = distKm([lng, lat], [o.lng, o.lat]);
      raw = sameCountry ? 600 + Math.round(400 * Math.exp(-d / 250)) : Math.round(600 * Math.exp(-d / 1800));
      exact = sameCountry && d < 60;
      text = exact ? `Spot on: ${km(d)} from ${esc(o.place)}!` : sameCountry ? `Right country, ${km(d)} from ${esc(o.place)}` : `You picked ${esc(c.name)}, ${km(d)} from ${esc(o.place)}`;
    } else {
      const dist = between(c, this.answer);
      exact = sameCountry;
      raw = exact ? 1000 : Math.round(1000 * Math.exp(-dist / 1800));
      text = exact ? 'Spot on!' : `You picked ${esc(c.name)} — ${km(dist)} away`;
    }
    const points = Math.max(0, raw - cost);
    this.total += points;
    this.result = { guess: c, exact, points, text };
    this.phase = 'reveal';
    ctx.globe.setFocus({ level: 'world', node: ctx.atlas.world }, { fly: false });
    ctx.globe.mark(this.answer, 'answer');
    if (c !== this.answer) ctx.globe.mark(c, 'guess');
    if (!exact && !o) ctx.globe.satellites.drawLink(c.dir, this.answer.dir);
    if (o) {
      ctx.labelAt('answer', o.lat, o.lng, `<b>📍 ${esc(o.place)}</b><span>${esc(this.dish.name)}</span>`);
      if (tap && !exact) ctx.globe.satellites.drawLink(ll2v(tap.lat, tap.lng, 1), ll2v(o.lat, o.lng, 1));
    } else ctx.label('answer', this.answer, `<b>${esc(this.answer.name)}</b><span>${esc(this.dish.name)}</span>`);
    frameCountries(ctx.globe, exact ? [c] : [c, this.answer]);
    this.draw();
  }

  finish() {
    this.ctx.reset();
    this.newBest = this.ctx.submit(foodGuesser.id, this.total);
    this.phase = 'done';
    this.draw();
  }

  stop() { this.stopped = true; }
}
