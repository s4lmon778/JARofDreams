import polygonClipping from 'polygon-clipping';
import { geoArea, geoCentroid } from 'd3-geo';
import { EARTH_KM, ll2v } from './geo.js';

/**
 * Cuts a country into puzzle pieces on a lat/lng grid.
 * Each piece keeps its true area, so the panel can read real numbers.
 */
export function cutIntoPieces(country) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const land of country.lands) {
    for (const [x, y] of land.coords[0]) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  const midLat = (minY + maxY) / 2;
  const spanX = (maxX - minX) * Math.cos((midLat * Math.PI) / 180);
  const spanY = maxY - minY;
  // Aim for roughly 5-6 cells across the longer side.
  const step = Math.max(Math.max(spanX, spanY) / 5.5, 0.35);
  const stepX = step / Math.max(Math.cos((midLat * Math.PI) / 180), 0.2);
  const stepY = step;

  const subject = country.lands.map((l) => l.coords);
  const pieces = [];
  let row = 0;
  for (let y = minY; y < maxY; y += stepY, row++) {
    let col = 0;
    for (let x = minX; x < maxX; x += stepX, col++) {
      const rect = [[[x, y], [x + stepX, y], [x + stepX, y + stepY], [x, y + stepY], [x, y]]];
      let out;
      try {
        out = polygonClipping.intersection(subject, rect);
      } catch {
        continue;
      }
      for (const poly of out) {
        // polygon-clipping winds exteriors counter-clockwise; d3-geo wants clockwise.
        const coords = poly.map((ring) => ring.slice().reverse());
        const g = { type: 'Polygon', coordinates: coords };
        const area = geoArea(g) * EARTH_KM * EARTH_KM;
        if (!(area > 1) || area > country.area * 1.5) continue;
        const c = geoCentroid(g);
        pieces.push({ coords, centroid: c, dir: ll2v(c[1], c[0]), area, row, col });
      }
    }
  }
  return pieces;
}
