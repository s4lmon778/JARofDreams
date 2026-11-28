// World Bank Indicators API: free, keyless, CORS-enabled. https://datahelpdesk.worldbank.org
const API = 'https://api.worldbank.org/v2/country/all/indicator/';

const INDICATORS = {
  pop: 'SP.POP.TOTL',
  gdpPc: 'NY.GDP.PCAP.CD',
  lifeExp: 'SP.DYN.LE00.IN',
  urban: 'SP.URB.TOTL.IN.ZS',
};

async function indicator(code) {
  const res = await fetch(`${API}${code}?format=json&mrnev=1&per_page=400`);
  if (!res.ok) throw new Error('World Bank ' + res.status);
  const json = await res.json();
  const rows = Array.isArray(json) ? json[1] || [] : [];
  const out = new Map();
  for (const r of rows) if (r.value != null && r.countryiso3code) out.set(r.countryiso3code, { v: r.value, year: r.date });
  return out;
}

/** Latest population, GDP per capita, life expectancy and urban share per ISO3 code. */
export async function loadIndicators() {
  const key = 'jar.wb.v1';
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) return new Map(JSON.parse(raw));
  } catch { /* ignore */ }
  const entries = await Promise.all(Object.entries(INDICATORS).map(async ([k, code]) => [k, await indicator(code)]));
  const byCountry = new Map();
  for (const [k, map] of entries) {
    for (const [iso, val] of map) {
      if (!byCountry.has(iso)) byCountry.set(iso, {});
      byCountry.get(iso)[k] = val.v;
      byCountry.get(iso)[k + 'Year'] = val.year;
    }
  }
  try { sessionStorage.setItem(key, JSON.stringify([...byCountry])); } catch { /* ignore */ }
  return byCountry;
}
