// Fetches current orbital elements (TLEs) for the satellite fleet from CelesTrak
// into public/sats/tle.json. Runs in the Pages workflow with the news desk.
// `--snapshot` also refreshes the bundled fallback in src/data/tle-snapshot.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const FLEET = [
  { id: 25544, name: 'ISS', full: 'International Space Station', kind: 'station', note: 'Crewed lab, continuously inhabited since 2000' },
  { id: 48274, name: 'Tiangong', full: 'Tiangong space station (Tianhe core)', kind: 'station', note: "China's crewed space station" },
  { id: 20580, name: 'Hubble', full: 'Hubble Space Telescope', kind: 'telescope', note: 'Optical space telescope, launched 1990' },
  { id: 43013, name: 'NOAA-20', full: 'NOAA-20 (JPSS-1)', kind: 'weather', note: 'Polar weather satellite' },
  { id: 49260, name: 'Landsat 9', full: 'Landsat 9', kind: 'earth', note: 'Images all of Earth’s land every 16 days' },
  { id: 40697, name: 'Sentinel-2A', full: 'Copernicus Sentinel-2A', kind: 'earth', note: 'European land-imaging satellite' },
  { id: 25994, name: 'Terra', full: 'Terra (EOS AM-1)', kind: 'earth', note: 'NASA climate and land observer' },
  { id: 27424, name: 'Aqua', full: 'Aqua (EOS PM-1)', kind: 'earth', note: 'NASA water-cycle observer' },
  { id: 43873, name: 'GPS III-1', full: 'GPS III SV01 (NAVSTAR 77)', kind: 'navigation', note: 'Navigation, medium Earth orbit' },
  { id: 41866, name: 'GOES-16', full: 'GOES-16 (GOES-East)', kind: 'weather', note: 'Geostationary weather watch over the Americas' },
];

async function fetchTle(id) {
  const res = await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${id}&FORMAT=TLE`, { headers: { 'user-agent': 'JARofDreams/1.0' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const lines = (await res.text()).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const l1 = lines.find((l) => l.startsWith('1 '));
  const l2 = lines.find((l) => l.startsWith('2 '));
  if (!l1 || !l2) throw new Error('no TLE');
  return [l1, l2];
}

const out = [];
for (const s of FLEET) {
  try {
    const [l1, l2] = await fetchTle(s.id);
    out.push({ ...s, l1, l2 });
  } catch (err) {
    console.log(`  skipped ${s.name}: ${err.message}`);
  }
  await new Promise((r) => setTimeout(r, 400)); // be gentle with CelesTrak
}
const data = { updated: new Date().toISOString(), sats: out };
const target = path.join(ROOT, '..', 'public', 'sats', 'tle.json');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(data));
if (process.argv.includes('--snapshot') && out.length) fs.writeFileSync(path.join(ROOT, '..', 'src', 'data', 'tle-snapshot.json'), JSON.stringify(data, null, 1));
console.log(`satellites: ${out.length}/${FLEET.length} TLEs -> public/sats/tle.json`);
