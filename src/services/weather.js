// Open-Meteo: free, keyless, CORS-enabled. https://open-meteo.com
const API = 'https://api.open-meteo.com/v1/forecast';
const CACHE_MIN = 20;

const WMO = {
  0: ['Clear', '☀'], 1: ['Mostly clear', '🌤'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁'],
  45: ['Fog', '🌫'], 48: ['Rime fog', '🌫'],
  51: ['Light drizzle', '🌦'], 53: ['Drizzle', '🌦'], 55: ['Heavy drizzle', '🌧'],
  56: ['Freezing drizzle', '🌧'], 57: ['Freezing drizzle', '🌧'],
  61: ['Light rain', '🌦'], 63: ['Rain', '🌧'], 65: ['Heavy rain', '🌧'],
  66: ['Freezing rain', '🌧'], 67: ['Freezing rain', '🌧'],
  71: ['Light snow', '🌨'], 73: ['Snow', '🌨'], 75: ['Heavy snow', '❄'], 77: ['Snow grains', '🌨'],
  80: ['Showers', '🌦'], 81: ['Showers', '🌧'], 82: ['Violent showers', '⛈'],
  85: ['Snow showers', '🌨'], 86: ['Snow showers', '❄'],
  95: ['Thunderstorm', '⛈'], 96: ['Thunderstorm, hail', '⛈'], 99: ['Thunderstorm, hail', '⛈'],
};

export const describe = (code) => WMO[code] || ['—', '·'];

const BASE = import.meta.env.BASE_URL;

function cached(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw);
    if (Date.now() - at > CACHE_MIN * 60000) return null;
    return data;
  } catch {
    return null;
  }
}

function store(key, data) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* full or blocked */ }
}

// Open-Meteo's free tier limits calls per visitor (and counts every place in a batch). After a
// 429, leave it alone for a while and serve the snapshot instead of hammering it.
let coolUntil = 0;
async function openMeteo(url) {
  if (Date.now() < coolUntil) throw new Error('Open-Meteo is rate-limiting this connection');
  const res = await fetch(url);
  if (res.status === 429) { coolUntil = Date.now() + 10 * 60000; throw new Error('Open-Meteo is rate-limiting this connection'); }
  if (!res.ok) throw new Error('Open-Meteo ' + res.status);
  return res.json();
}

// ---------------------------------------------------------------- the deploy-time snapshot
// Built every 3 hours by the Pages workflow (scripts/fetch-weather.mjs): 48 hourly values per
// capital, so "now" is read from the right hour even when the file is a few hours old.
let snapPromise = null, snapAt = 0;
export function loadSnapshot() {
  // Re-read every half hour: a long-open tab picks up the next deploy's snapshot.
  if (Date.now() - snapAt > 30 * 60000) { snapPromise = null; snapAt = Date.now(); }
  snapPromise ||= fetch(`${BASE}weather/now.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return snapPromise;
}

const hourOf = (s) => {
  if (!s?.t0 || !s.T?.length) return -1;
  const i = Math.floor((Date.now() / 1000 - s.t0) / 3600);
  return i >= 0 && i < s.T.length ? i : -1;
};
const localIso = (s, unix) => new Date((unix + (s.off || 0)) * 1000).toISOString().slice(0, 16);

function fromSnapshot(snap, points) {
  const out = [];
  for (const p of points) {
    const s = snap.places[p.id];
    const i = hourOf(s);
    if (i < 0) continue;
    out.push({
      id: p.id, name: p.name, place: p.place, lat: p.lat, lon: p.lon,
      temp: s.T[i], code: s.C[i], wind: s.W[i], hum: s.H[i], isDay: s.N[i],
      time: localIso(s, s.t0 + i * 3600), tz: s.tz,
    });
  }
  return out;
}

/** The same shape as an Open-Meteo forecast response, built from a capital's snapshot entry. */
export async function snapshotForecast(id) {
  const snap = await loadSnapshot();
  const s = snap?.places?.[id];
  const i = hourOf(s);
  if (i < 0) return null;
  return {
    snapshot: snap.updated,
    timezone_abbreviation: s.tz,
    current: {
      temperature_2m: s.T[i], apparent_temperature: s.A?.[i] ?? s.T[i], weather_code: s.C[i],
      wind_speed_10m: s.W[i], relative_humidity_2m: s.H[i], is_day: s.N[i], time: localIso(s, s.t0 + i * 3600),
    },
    daily: { time: s.d.t.map((u) => localIso(s, u).slice(0, 10)), weather_code: s.d.c, temperature_2m_max: s.d.hi, temperature_2m_min: s.d.lo, precipitation_probability_max: s.d.p },
  };
}

/**
 * Current weather at every capital: from the deploy-time snapshot when it's there (no calls to
 * Open-Meteo at all), otherwise live in batches as before.
 */
export async function loadGlobalWeather(points) {
  const snap = await loadSnapshot();
  if (snap?.places) {
    const list = fromSnapshot(snap, points);
    if (list.length > points.length * 0.5) return list;
  }
  const hit = cached('jar.weather.global');
  if (hit) return hit;
  const out = [];
  const size = 80;
  for (let i = 0; i < points.length; i += size) {
    const batch = points.slice(i, i + size);
    const url = `${API}?latitude=${batch.map((p) => p.lat.toFixed(2)).join(',')}&longitude=${batch.map((p) => p.lon.toFixed(2)).join(',')}` +
      '&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m,is_day&timezone=auto';
    let json = await openMeteo(url);
    if (!Array.isArray(json)) json = [json];
    json.forEach((r, k) => {
      const p = batch[k];
      const c = r.current || {};
      out.push({
        id: p.id, name: p.name, place: p.place, lat: p.lat, lon: p.lon,
        temp: c.temperature_2m, code: c.weather_code, wind: c.wind_speed_10m, hum: c.relative_humidity_2m,
        isDay: c.is_day, time: c.time, tz: r.timezone_abbreviation,
      });
    });
  }
  store('jar.weather.global', out);
  return out;
}

/**
 * Forecast for one place, live from Open-Meteo (one location, cached for 20 minutes). If that
 * fails, the country's capital from the snapshot stands in (`fallbackId` is its ISO3 code).
 */
export async function loadForecast(lat, lon, fallbackId) {
  const key = `jar.weather.${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cached(key);
  if (hit) return hit;
  const url = `${API}?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}` +
    '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=6&timezone=auto';
  try {
    const data = await openMeteo(url);
    store(key, data);
    return data;
  } catch (err) {
    const snap = fallbackId && (await snapshotForecast(fallbackId));
    if (snap) return snap;
    throw err;
  }
}
