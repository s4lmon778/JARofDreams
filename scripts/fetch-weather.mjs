// Weather for every capital, fetched once per deploy (every 3 hours) into
// public/weather/now.json. Visitors read this file instead of each asking Open-Meteo for
// ~250 places, which used up Open-Meteo's free per-visitor quota after a few page loads.
// It holds the next 48 hours, so the page can show the current hour's conditions even when
// the snapshot is a few hours old; plus 6 daily forecasts for the panel's fallback.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.open-meteo.com/v1/forecast';
const HOURLY = ['temperature_2m', 'apparent_temperature', 'weather_code', 'wind_speed_10m', 'relative_humidity_2m', 'is_day'];
const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max'];
const BATCH = 50;

const countries = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/countries.json'), 'utf8'));
const points = countries
  .map((c) => { const ll = c.capLatLng || c.latlng; return ll && { id: c.cca3, lat: ll[0], lon: ll[1] }; })
  .filter(Boolean);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function batch(list) {
  const url = `${API}?latitude=${list.map((p) => p.lat.toFixed(2)).join(',')}&longitude=${list.map((p) => p.lon.toFixed(2)).join(',')}` +
    `&hourly=${HOURLY.join(',')}&forecast_hours=48&daily=${DAILY.join(',')}&forecast_days=6&timezone=auto&timeformat=unixtime`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { 'user-agent': 'JARofDreams/1.0' } });
    if (res.status === 429) { console.log('  rate limited, waiting a minute'); await wait(65000); continue; }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    return Array.isArray(json) ? json : [json];
  }
  throw new Error('rate limited');
}

const round = (a, d = 1) => (a || []).map((v) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d));
const out = {};
for (let i = 0; i < points.length; i += BATCH) {
  const list = points.slice(i, i + BATCH);
  try {
    const rows = await batch(list);
    rows.forEach((r, k) => {
      const h = r.hourly || {}, d = r.daily || {};
      out[list[k].id] = {
        tz: r.timezone_abbreviation, off: r.utc_offset_seconds,
        t0: h.time?.[0], // unix seconds of the first hour
        T: round(h.temperature_2m), A: round(h.apparent_temperature), C: h.weather_code,
        W: round(h.wind_speed_10m, 0), H: h.relative_humidity_2m, N: h.is_day,
        d: { t: d.time, c: d.weather_code, hi: round(d.temperature_2m_max), lo: round(d.temperature_2m_min), p: d.precipitation_probability_max },
      };
    });
  } catch (err) {
    console.log(`  skipped batch ${i / BATCH + 1}: ${err.message}`);
  }
  await wait(3000); // be gentle with Open-Meteo
}

const n = Object.keys(out).length;
const target = path.join(ROOT, 'public', 'weather', 'now.json');
fs.mkdirSync(path.dirname(target), { recursive: true });
if (n) fs.writeFileSync(target, JSON.stringify({ updated: new Date().toISOString(), places: out }));
console.log(`weather: ${n}/${points.length} capitals -> public/weather/now.json`);
