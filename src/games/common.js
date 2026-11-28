import * as THREE from 'three';
import { distKm } from '../data/geo.js';
import { clamp } from '../util/anim.js';

export const shuffle = (a) => {
  const r = a.slice();
  for (let i = r.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [r[i], r[j]] = [r[j], r[i]]; }
  return r;
};

export const between = (a, b) => (a === b ? 0 : distKm(a.centroid, b.centroid));

/** Flies the camera so every given country is in view. */
export function frameCountries(globe, list) {
  const sum = new THREE.Vector3();
  for (const c of list) sum.add(c.dir);
  if (sum.lengthSq() < 1e-4) sum.copy(list[0].dir);
  sum.normalize();
  let a = 0;
  for (const c of list) a = Math.max(a, sum.angleTo(c.dir) + c.angRadius * 0.7);
  a = Math.min(Math.PI / 2, a + 0.12);
  const tanMin = globe.freeTan();
  const r = 1.12;
  const dist = r * Math.cos(a) + (r * Math.sin(a)) / (tanMin * 0.74);
  globe.flyTo(sum, clamp(dist, 1.8, 5), 1.2);
}

/** Game frame: header with title, round and score, then the body. */
export function shell({ title, round, rounds, score, body, best }) {
  return `
    <header class="g-head">
      <div>
        <div class="kicker">${title}${rounds ? ` · round ${round} of ${rounds}` : ''}</div>
        <div class="g-score"><b>${score.toLocaleString('en-US')}</b><span>${best ? `best ${best.toLocaleString('en-US')}` : 'points'}</span></div>
      </div>
      <button class="icon close" data-act="quit" aria-label="Quit game">×</button>
    </header>
    <div class="g-body">${body}</div>`;
}
