# JAR of Dreams

A spinning globe you can take apart. Tap a continent and it lifts out of the planet; tap again for a subregion, a country, its separate lands, and finally a pile of puzzle pieces. Every place has its own **jar** of notes and lists — the friends who live there, places to visit, food to try. Live weather sits on every capital, three games are played on the globe itself, and when nobody touches it the page tours itself with satellites bouncing from country to country.

Live site (once Pages is on): `https://<your-user>.github.io/JARofDreams/`

## What's in it

| | |
|---|---|
| **Teardown** | World → region → subregion → country → lands → pieces. One input drives it: the focused place plus an *Explode* amount (0–100%). Every country's lift, push and tint is a function of those two, so the camera, labels and panels always agree. |
| **Core** | Cuts a 90° wedge out of the planet and shows its five layers at their real depths (crust 0–35 km down to the inner core at 5,150–6,371 km). |
| **Weather** | Live current conditions for ~250 capitals as temperature columns, plus a 6-day forecast in each country's panel. |
| **Games** | *Food Guesser* (a real dish from TheMealDB — tap its country), *Flag Hunt* (20 s per flag, speed bonus), *Weather Duel* (which capital is warmer right now? keep the streak). |
| **Jar** | Notes and any number of lists for every region, subregion and country. Saved in the browser as a guest; synced to Firestore when signed in with Google or GitHub. Guest data moves into the account on first sign-in. |
| **Idle tour** | After 12 s of quiet the globe spins, satellites arc between countries (each landing shows that country's live temperature), and every few seconds a region tears itself down and shows its numbers. Any click, drag, wheel or key hands control back. |

Keys: `Esc` back up a level · `W` weather · `C` core · `G` games · `J` my jar. Deep links work: `#country:JPN`, `#region:Asia`, `#pieces:BRA`.

## Data sources (all free, no API keys)

- **Shapes** — Natural Earth 1:110m via [`world-atlas`](https://github.com/topojson/world-atlas).
- **Countries** — names, regions, languages, currencies from [mledoze/countries](https://github.com/mledoze/countries) (ODbL), bundled in `src/data/countries.json`.
- **Live indicators** — population, GDP per person, life expectancy, urban share and capital coordinates from the [World Bank API](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392).
- **Weather** — [Open-Meteo](https://open-meteo.com) current conditions and forecasts.
- **Dishes** — [TheMealDB](https://www.themealdb.com/api.php) public test key. Only cuisines that currently return dishes are used (`src/data/meal-areas.json`).
- **Flags** — [flagcdn.com](https://flagcdn.com).

REST Countries was the first choice but its free v3 API now needs a key, so it isn't used.

## Run it

```bash
npm install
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
  services/          World Bank, Open-Meteo, TheMealDB, account (local / Firebase)
```

Built with three.js, d3-geo, three-conic-polygon-geometry, polygon-clipping, Vite and Firebase.
