# JAR of Dreams

A spinning globe you can take apart. Tap a continent and it lifts out of the planet; tap again for a subregion, a country, its separate lands, and finally a pile of puzzle pieces. Every place has its own **jar** of notes and lists — the friends who live there, places to visit, food to try. Live weather sits on every capital, three games are played on the globe itself, and when nobody touches it the page tours itself with satellites bouncing from country to country.

Live site (once Pages is on): `https://<your-user>.github.io/JARofDreams/`

## What's in it

| | |
|---|---|
| **Teardown** | World → region → subregion → country → then the country's **official subdivisions, level by level** (e.g. United States → states and territories → counties; each country's own hierarchy, as deep as it publishes). Tap a unit to select it, tap again to break it into the next level. One input drives it: the focused place plus an *Explode* amount (0–100%). Every country's lift, push and tint is a function of those two, so the camera, labels and panels always agree. |
| **Core** | Cuts a 90° wedge out of the planet and shows its five layers at their real depths (crust 0–35 km down to the inner core at 5,150–6,371 km). |
| **Weather** | Live current conditions for ~250 capitals as temperature columns, plus a 6-day forecast in each country's panel. |
| **Games** | *Food Guesser* (a real dish from TheMealDB — tap its country), *Flag Hunt* (20 s per flag, speed bonus), *Weather Duel* (which capital is warmer right now? keep the streak). |
| **News** | Every place gets stories from three independent sources: **Local press** (GDELT — live, outlets based in that country, in their own languages, with a translate link), the **News desk** (70 regional and national outlets via RSS, refreshed every 3 hours) and **Wikipedia Current Events**. Filter by source or switch to English only. Open it from the panel's News tab, or the dock's News button for the whole world. |
| **Facts** | Fun facts for every country, subregion, region and the planet: size twins, density ranks, neighbours, what's on the other side of the Earth, live weather and World Bank ranks, plus Wikidata (highest peak, driving side, anthem, founding) and a Wikipedia intro. Save any fact into the place's jar. |
| **Jar** | Notes and any number of lists for every region, subregion and country. Saved in the browser as a guest; synced to Firestore when signed in with Google or GitHub. Guest data moves into the account on first sign-in. |
| **Satellites** | Ten real satellites on their true orbits right now (ISS, Tiangong, Hubble, NOAA-20, Landsat 9, Sentinel-2A, Terra, Aqua, a GPS III and geostationary GOES-16), propagated with SGP4 from CelesTrak elements. Click one (or the dock's **ISS** button) for a live card — what it's over, altitude, speed, orbit — plus its ground track. **Ride along** puts the camera in a chase view behind it, with yesterday's real satellite-camera imagery draped on the ground ahead (and shown in the card); time can run live, 60x or 600x. Altitudes are drawn on a log scale so low and geostationary orbits both fit. |
| **Day and night** | The real sun position splits the globe into day and night; city lights come on in the dark half. Toggle with **Night**. |
| **Languages** | Bottom-bar switcher with English, 中文, Español, हिन्दी, العربية (right-to-left), Português, Français, Русский, 日本語 and Deutsch. Country names come from the browser's own CLDR data (`Intl.DisplayNames`), region names from a built-in table, state/province names from Wikidata. Every place also shows its **local name** in its own language, unless that's already the interface language. Facts, news and game details are still English. |
| **Stats** | Bottom-left: FPS with a sparkline and frame time; click for draw calls, triangles, countries drawn, shadows, resolution, satellites, sim time and GPU, plus a quality switch (auto / high / low). |
| **Idle tour** | After 12 s of quiet the globe spins, satellites arc between countries (each landing shows that country's live temperature), and every few seconds a region tears itself down and shows its numbers. Any click, drag, wheel or key hands control back. |

The idle tour uses them too: satellite landings show that country's latest headline, and every region teardown shows a fun fact.

Rendering: all resting land is one batched mesh (tops, walls, outlines) with per-country state in a float texture, so the whole planet is ~25 draw calls; countries pick by geography rather than raycasting; low-poly colours use per-face centres instead of `flat` varyings (which ANGLE's Direct3D backend drops). On an RTX 3070 with vsync off: world ~340 fps, a torn-down region ~210 fps.

Keys: `Esc` back up a level · `W` weather · `C` core · `N` news · `F` facts · `G` games · `J` my jar · `I` ISS · `D` day/night. Deep links work: `#country:JPN`, `#region:Asia`, `#pieces:BRA`.

## Data sources (all free, no API keys)

- **Shapes** — Natural Earth 1:110m via [`world-atlas`](https://github.com/topojson/world-atlas).
- **Terrain** — NASA Blue Marble imagery with shaded relief and ocean-floor bathymetry, plus an elevation map and water mask (public domain; copies from the [three-globe](https://github.com/vasturiano/three-globe) example set) in `public/textures/`. Drawn low-poly: every triangle takes one flat colour. The imagery is read as data and drawn in a simple palette — forest, grass, savanna, desert, rock, snow, and three sea depths — with relief lighting from the real elevation (about 11x exaggerated). Cut walls show turf, soil and rock, glowing hot toward the base. Wherever a block lifts, it leaves a pit: the sea surface is cut away, layered rock walls drop to a glowing lava floor, and the block casts its shadow into the hole (a mask of the map's countries tells the sea shader where land used to be).
- **Countries** — names, regions, languages, currencies from [mledoze/countries](https://github.com/mledoze/countries) (ODbL), bundled in `src/data/countries.json`.
- **Live indicators** — population, GDP per person, life expectancy, urban share and capital coordinates from the [World Bank API](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392).
- **Weather** — [Open-Meteo](https://open-meteo.com) current conditions and forecasts.
- **Dishes** — [TheMealDB](https://www.themealdb.com/api.php) public test key. Only cuisines that currently return dishes are used (`src/data/meal-areas.json`).
- **Flags** — [flagcdn.com](https://flagcdn.com).
- **Local press** — [GDELT DOC API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/). One request per 5 s per visitor; the app queues and backs off.
- **News desk** — the RSS feeds listed in `scripts/feeds.json` (BBC, Al Jazeera, NHK, The Japan Times, Times of India, Africanews, Daily Maverick, Kyiv Independent, MercoPress, ABC Australia, RNZ and ~60 more). `scripts/fetch-news.mjs` collects them into `news/desk.json` during each Pages build; the workflow also runs every 3 hours. Run `npm run news` locally. Headlines link out to the publisher.
- **Satellites** — orbital elements from [CelesTrak](https://celestrak.org) (fetched by `scripts/fetch-tle.mjs` during each Pages build, with a bundled fallback), propagated with [satellite.js](https://github.com/shashwatak/satellite-js).
- **Night lights** — NASA Black Marble city lights (public domain).
- **Official subdivisions** — [geoBoundaries](https://www.geoboundaries.org) (gbOpen, CC BY 4.0), loaded per country and level on demand, simplified in the browser. Countries with no published subdivisions fall back to grid pieces.
- **Ride-along imagery** — real true-colour imagery from the VIIRS camera on NOAA-20 (or MODIS on Terra) via [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api), fetched for the ground ahead of the satellite.
- **Facts** — [Wikidata SPARQL](https://query.wikidata.org) and the [Wikipedia REST API](https://en.wikipedia.org/api/rest_v1/).

REST Countries was the first choice but its free v3 API now needs a key, so it isn't used.

## Run it

```bash
npm install
npm run news       # optional: build the RSS news desk into public/news/
npm run sats       # optional: fetch current satellite orbits into public/sats/
npm run dev        # http://localhost:5173/JARofDreams/
npm run build      # → dist/
```

## Deploy to GitHub Pages

`.github/workflows/deploy.yml` builds and deploys on every push to `main`. In the repo: **Settings → Pages → Source: GitHub Actions**.

## Sign-in setup (Google + GitHub)

Sign-in uses Firebase Authentication and Firestore, which both work from a static GitHub Pages site. Until it's configured the site still works fully — the jar just stays in the browser.

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com) and add a **Web app**. Copy its config.
2. **Authentication → Sign-in method**: enable **Google**. Enable **GitHub** too — it asks for a Client ID and secret: create an OAuth App at GitHub → Settings → Developer settings → OAuth Apps, using the callback URL Firebase shows you.
3. **Authentication → Settings → Authorized domains**: add `<your-user>.github.io`.
4. **Firestore Database**: create it, then paste `firestore.rules` into the Rules tab and publish (each user can only read and write their own jar).
5. Give the build the config:
   - Locally: copy `.env.example` to `.env.local` and fill it in.
   - Pages: repo **Settings → Secrets and variables → Actions → Variables**, add `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` (and optionally `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`). Re-run the deploy workflow.

These Firebase web values are public identifiers, not secrets; access is enforced by Auth and the Firestore rules.

Data layout: `users/{uid}` holds best scores; `users/{uid}/places/{placeKey}` holds `{ name, notes[], lists[{ title, items[] }] }`.

## Code map

```
src/
  main.js            app controller: navigation, dock, auth UI, modals
  data/geo.js        place tree (world → regions → subregions → countries → lands), areas, centroids
  data/pieces.js     cuts a country into puzzle pieces on a lat/lng grid
  globe/globe.js     renderer, camera flights, country blocks, teardown state, picking
  globe/satellites.js idle comets + game arcs
  globe/weatherLayer.js temperature columns
  globe/cutaway.js   Earth-layer wedge
  ui/                panel, jar, labels, idle tour
  games/             host + Food Guesser, Flag Hunt, Weather Duel
  services/          World Bank, Open-Meteo, TheMealDB, news, facts, account (local / Firebase)
scripts/
  feeds.json         the news desk's outlets, tagged by region and country
  fetch-news.mjs     builds public/news/desk.json (runs in the Pages workflow)
```

Built with three.js, d3-geo, three-conic-polygon-geometry, polygon-clipping, Vite and Firebase.
