import { sim } from '../util/simclock.js';

/**
 * Corner readout: FPS with a sparkline, frame time, draw calls and what the
 * renderer is doing. Click to expand; the quality switch lives in the expanded view.
 */
export class Stats {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('stats');
    this.hist = new Float32Array(120);
    this.i = 0;
    this.acc = 0;
    this.frames = 0;
    this.fps = 0;
    this.worst = 0;
    this.open = false;
    try { this.open = localStorage.getItem('jar.stats.open') === '1'; } catch { /* ignore */ }
    const gl = app.globe.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.gpu = String(raw || 'unknown').replace(/^ANGLE \((.*)\)$/, '$1').replace(/,? ?Direct3D.*$/, '').replace(/\s*\(0x[0-9a-f]+\)/i, '').slice(0, 60);
    this.render();
    this.el.addEventListener('click', (e) => {
      const q = e.target.closest('[data-q]');
      if (q) { app.globe.setQuality(q.dataset.q); this.render(); return; }
      if (e.target.closest('[data-toggle]')) {
        this.open = !this.open;
        try { localStorage.setItem('jar.stats.open', this.open ? '1' : '0'); } catch { /* ignore */ }
        this.render();
      }
    });
    app.globe.on('frame', (dt) => this.tick(dt));
  }

  tick(dt) {
    this.hist[this.i++ % this.hist.length] = dt;
    this.acc += dt;
    this.frames++;
    this.worst = Math.max(this.worst, dt);
    if (this.acc >= 0.25) {
      this.fps = this.frames / this.acc;
      this.ms = (this.acc / this.frames) * 1000;
      this.worstMs = this.worst * 1000;
      this.acc = 0; this.frames = 0; this.worst = 0;
      this.update();
    }
  }

  render() {
    this.el.innerHTML = `
      <button class="st-pill" data-toggle title="Rendering stats">
        <canvas width="120" height="28" data-spark></canvas>
        <span class="st-fps"><b data-fps>—</b> FPS</span>
        <span class="st-ms" data-ms></span>
      </button>
      ${this.open ? `<div class="st-body">
        <dl>
          <dt>Frame</dt><dd data-frame>—</dd>
          <dt>Draw calls</dt><dd data-calls>—</dd>
          <dt>Triangles</dt><dd data-tris>—</dd>
          <dt>Countries drawn</dt><dd data-vis>—</dd>
          <dt>Shadows</dt><dd data-shadow>—</dd>
          <dt>Resolution</dt><dd data-res>—</dd>
          <dt>Satellites</dt><dd data-sats>—</dd>
          <dt>Sim time</dt><dd data-sim>—</dd>
          <dt>GPU</dt><dd class="st-gpu" title="${this.gpu}">${this.gpu}</dd>
        </dl>
        <div class="st-q">${['auto', 'low', 'medium', 'high'].map((q) => `<button class="chip ${this.app.globe.quality === q ? 'on' : ''}" data-q="${q}">${q}</button>`).join('')}</div>
      </div>` : ''}`;
    this.update();
  }

  update() {
    const $ = (s) => this.el.querySelector(s);
    const g = this.app.globe;
    const info = g.renderer.info.render;
    if ($('[data-fps]')) {
      $('[data-fps]').textContent = this.fps ? Math.round(this.fps) : '—';
      $('[data-fps]').className = this.fps >= 50 ? 'good' : this.fps >= 30 ? 'ok' : 'bad';
    }
    if ($('[data-ms]')) $('[data-ms]').textContent = this.ms ? `${this.ms.toFixed(1)} ms` : '';
    this.spark();
    if (!this.open) return;
    const set = (k, v) => { const e = $(`[data-${k}]`); if (e) e.textContent = v; };
    set('frame', this.ms ? `${this.ms.toFixed(1)} ms avg · ${this.worstMs.toFixed(1)} worst` : '—');
    set('calls', info.calls.toLocaleString('en-US'));
    set('tris', (info.triangles / 1000).toFixed(0) + 'k');
    set('vis', `${g.stats.visible} of ${g.views.size} (${g.stats.culled} behind the horizon)`);
    set('shadow', g.renderer.shadowMap.enabled ? 'on' : 'off');
    set('res', `${g.renderer.getPixelRatio().toFixed(2)}× · ${g.quality === 'auto' ? 'auto → ' + g.tier : g.tier}`);
    set('sats', `${g.fleet.items.length} tracked`);
    const d = sim.now();
    set('sim', `${d.toISOString().slice(11, 19)} UTC${sim.warp !== 1 ? ` · ${sim.warp}×` : ''}`);
  }

  spark() {
    const c = this.el.querySelector('[data-spark]');
    if (!c) return;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height, n = this.hist.length;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(23,33,43,0.08)';
    ctx.fillRect(0, h - (h * 16.7) / 50, w, 1); // 60 fps line
    ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const dt = this.hist[(this.i + k) % n] * 1000;
      const y = h - Math.min(h, (h * dt) / 50);
      if (k === 0) ctx.moveTo(0, y); else ctx.lineTo((k / (n - 1)) * w, y);
    }
    ctx.strokeStyle = this.fps >= 50 ? '#2f7d5b' : this.fps >= 30 ? '#c98a1b' : '#d8431a';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}
