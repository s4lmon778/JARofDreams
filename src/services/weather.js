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

function cached(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw);
    if (Date.now() - at > CACHE_MIN * 60000) return null;
    return data;
  } catch {
    return null;
  }
}

function store(key, data) {
  try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* full or blocked */ }
}

/**
 * Current weather at every capital, fetched in batches (Open-Meteo accepts
 * comma-separated coordinate lists and returns one result per location).
 */
export async function loadGlobalWeather(points) {
  const hit = cached('jar.weather.global');
  if (hit) return hit;
  const out = [];
  const size = 80;
  const batches = [];
  for (let i = 0; i < points.length; i += size) batches.push(points.slice(i, i + size));
  await Promise.all(
    batches.map(async (batch) => {
      const url = `${API}?latitude=${batch.map((p) => p.lat.toFixed(2)).join(',')}&longitude=${batch.map((p) => p.lon.toFixed(2)).join(',')}` +
        '&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m,is_day&timezone=auto';
      const res = await fetch(url);
      if (!res.ok) throw new Error('Open-Meteo ' + res.status);
      let json = await res.json();
      if (!Array.isArray(json)) json = [json];
      json.forEach((r, i) => {
        const p = batch[i];
        const c = r.current || {};
        out.push({
          id: p.id, name: p.name, place: p.place, lat: p.lat, lon: p.lon,
          temp: c.temperature_2m, code: c.weather_code, wind: c.wind_speed_10m, hum: c.relative_humidity_2m,
          isDay: c.is_day, time: c.time, tz: r.timezone_abbreviation,
        });
      });
    }),
  );
  store('jar.weather.global', out);
  return out;
}

export async function loadForecast(lat, lon) {
  const key = `jar.weather.${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cached(key);
  if (hit) return hit;
  const url = `${API}?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}` +
    '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=6&timezone=auto';
  const res = await fetch(url);
  if (!res.ok) throw new Error('Open-Meteo ' + res.status);
  const data = await res.json();
  store(key, data);
  return data;
}
