import { foodGuesser } from './foodGuesser.js';
import { flagHunt } from './flagHunt.js';
import { weatherDuel } from './weatherDuel.js';
import { account } from '../services/account.js';
import { esc } from '../ui/format.js';

export const GAMES = [foodGuesser, flagHunt, weatherDuel];

/** Runs one game at a time in the right-hand slot and routes globe taps to it. */
export class GameHost {
  constructor(app) {
    this.app = app;
    this.card = document.getElementById('gamecard');
    this.current = null;
    this.def = null;
    this.card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !this.current) return;
      if (b.dataset.act === 'quit') this.stop();
      else this.current.onAction(b.dataset.act, b);
    });
  }

  menuHTML() {
    return `
      <h2>Games</h2>
      <p class="muted">Every game is played on the globe. Best scores save to your jar${account.mode === 'cloud' ? ' and your account' : ''}.</p>
      <div class="gmenu">${GAMES.map((g) => `
        <button class="gm" data-game="${g.id}">
          <span class="gm-i">${g.icon}</span>
          <span class="gm-t"><b>${esc(g.title)}</b><span>${esc(g.blurb)}</span></span>
          <span class="gm-b">${account.best(g.id) ? 'best ' + account.best(g.id).toLocaleString('en-US') : 'new'}</span>
        </button>`).join('')}
      </div>`;
  }

  start(id) {
    const def = GAMES.find((g) => g.id === id);
    if (!def) return;
    if (def.needsWeather && !this.app.weatherReady) {
      this.app.toast('Live weather is still loading — try again in a moment.');
      return;
    }
    this.stop(true);
    const app = this.app;
    this.def = def;
    app.enterGame();
    this.card.hidden = false;
    requestAnimationFrame(() => this.card.classList.add('open'));
    const ctx = {
      atlas: app.atlas,
      globe: app.globe,
      weatherFor: (c) => app.weatherFor(c),
      render: (html) => { this.card.innerHTML = html; },
      best: (gid) => account.best(gid),
      submit: (gid, score) => account.submitScore(gid, score),
      label: (id, c, html) => app.labels.set('game:' + id, {
        anchor: (out) => app.globe.anchor(c, out, 0.05), html: `<div class="lbl-body">${html}</div>`, cls: 'callout', lead: 30,
      }),
      reset: () => {
        app.globe.clearMarks();
        app.globe.satellites.clearLinks();
        app.labels.clear('game:');
        app.globe.setFocus({ level: 'world', node: app.atlas.world }, { fly: false });
      },
    };
    this.current = def.create(ctx);
    this.current.start();
  }

  onCountry(c) { this.current?.onCountry(c); }

  stop(silent = false) {
    if (!this.current) return;
    this.current.stop();
    this.current = null;
    this.def = null;
    const app = this.app;
    app.globe.clearMarks();
    app.globe.satellites.clearLinks();
    app.labels.clear('game:');
    this.card.classList.remove('open');
    setTimeout(() => { if (!this.current) this.card.hidden = true; }, 320);
    if (!silent) app.exitGame();
  }
}
