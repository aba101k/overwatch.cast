# Overwatch Cloud

**Climate forecasting, conservation and astronomy.** Live at <https://overwatch.aba1.art>.

Overwatch started as a class exercise to build a weather app. It is growing into an
AI-based forecasting platform for predicting hazards and protecting the green environment.

- **Mission:** reduce the harm and the costly mistakes that changing weather causes, by
  predicting what is coming as accurately as we can.
- **Vision:** go beyond the atmosphere: from weather and climate to space and astronomical
  intelligence.

| Phase | What | Status |
|---|---|---|
| 0 | Weather app | Done |
| 1 | AI hazard prediction and green conservation | **This release** |
| Z | Space and astronomical intelligence | Next |

## What Phase 1 does

Pick any place (search, a shared link, or your GPS) and Overwatch shows:

- **Hazards in the next 7 days.** Heavy rain, flooding, landslide, thunderstorm and hail,
  strong wind, heat, dry spell, fire weather and air quality, each rated *clear*, *watch*,
  *warning* or *severe*, worst first. Every item opens to show the numbers behind it and
  what to do.
- **The terrain of the place.** A contour map drawn from real elevation data around the
  point, tinted by the worst hazard level. The same data gives the slope figure that the
  landslide check needs.
- **A 16-day outlook.** Rain bars against the heavy-rain line, with temperatures.
- **Land and water.** Slope, 30-day rain against water demand, topsoil moisture and dry
  days, with practical conservation steps for that ground.
- **Ask Overwatch.** The Overwatch agent on A1Ai, signed in with A1A ID. It receives the
  same numbers the page shows, so it explains the readings instead of inventing its own.

### Hazards come from rules, not from the AI

A wrong warning costs trust, and a missed one costs more. So hazard levels come from
forecast numbers checked against fixed thresholds in [`js/hazards.js`](js/hazards.js),
and every result carries the numbers that produced it. The AI explains the levels and
answers questions, but it never sets them.

Overwatch is **not an official warning service**, and the page says so beside every
reading, with a link to Meteo Rwanda.

## Hazard thresholds

Levels are *watch / warning / severe*. All values live in `THRESHOLDS` in `js/hazards.js`;
the page, the AI context and the tests all read them from there.

| Hazard | Measure | Watch | Warning | Severe | Basis |
|---|---|---|---|---|---|
| Heavy rain | Wettest day, next 7 days | 30 mm | 50 mm | 100 mm | Overwatch default |
| Flooding | Wettest 3 days in a row (rain already fallen counts) | 60 mm | 100 mm | 150 mm | Overwatch default |
| Flooding | River peak vs 90-day median (GloFAS), rivers ≥ 5 m³/s only | 2× | 3× | 5× | Overwatch default |
| Landslide | 3-day rain **and** steepest slope within ~1 km | 50 mm on 10° | 80 mm on 15° | 120 mm on 20° | Overwatch default; rain levels × 0.75 after ≥ 100 mm in the last 14 days |
| Thunderstorm | WMO weather code | Thunderstorm (95) | With hail (96, 99) | none | WMO 4677 |
| Strong wind | Daily max gust | 50 km/h | 75 km/h | 100 km/h | Beaufort 7 / 9 / 10–11 |
| Heat | Daily max feels-like | 32 °C | 39 °C | 52 °C | NOAA heat-index bands |
| Dry spell | Days in a row under 1 mm, through today | 10 | 20 | 30 | Overwatch default |
| Fire weather | Same day: temperature, min humidity, gusts | 28 °C, 30 %, 30 km/h | 32 °C, 20 %, 40 km/h | 35 °C, 15 %, 50 km/h | Hot-dry-windy rule; a watch becomes a warning after 14 dry days |
| Air quality | Daily mean PM2.5 | 37.5 µg/m³ | 75 µg/m³ | 150 µg/m³ | WHO 2021 interim targets 3 and 1 |

The rows marked *Overwatch default* are reasonable starting values, not calibrated ones.
The single most valuable next step for Phase 1 is to calibrate them against past events.
Good sources are Meteo Rwanda's rainfall records and the disaster records of MINEMA (the
Ministry in Charge of Emergency Management).

## Connecting Ask Overwatch to A1Ai

Overwatch has **no server and no secrets**. Sign-in reuses A1Ai's own A1A ID flow:

1. **Sign in with A1A ID** opens `https://ai.aba1.art/v1/auth/a1a-id/start?mode=popup&redirect=1`.
2. A1Ai sends the person to `aba1.art/auth/authorize` (service `a1ai`), then back to its callback.
3. A1Ai's callback page posts an A1Ai session token to this window, which checks the
   message came from `https://ai.aba1.art`.
4. Questions go to `POST https://ai.aba1.art/v1/chat/stream` with `agent: "overwatch"`.

If the browser blocks the popup, the page signs in in the same tab instead and reads the
token from the URL fragment, then removes it from the address bar.

**One change is needed on A1Ai before this works.** A1Ai only accepts browser requests from
origins it lists, and today it refuses `overwatch.aba1.art` (requests from it get a 403). In the
`a1ai` Vercel project (account `callofcodesrw-arch`), Settings → Environment Variables:

```ini
# append, keeping the existing entries and their order
CORS_ORIGINS=<existing>,https://overwatch.aba1.art
APP_ORIGINS=<existing>,https://overwatch.aba1.art
```

Then redeploy A1Ai. `CORS_ORIGINS` lets the page ask questions; `APP_ORIGINS` lets the
sign-in popup hand the token back. Do not put `overwatch.aba1.art` first in `APP_ORIGINS`:
the first entry is where A1Ai's own sign-ins land by default.

Until then the hazard dashboard works fully. The Ask panel says it can't reach A1Ai, and
it never silently fails.

The `overwatch` slug already registered in A1A ID is not used yet. It becomes useful when
Overwatch gets its own server, for example to send alerts to people who subscribe.

## Data sources

All free and keyless, so nothing secret ships in the page.

| Data | Source |
|---|---|
| Forecast, 30 days of history, soil moisture, evapotranspiration | [Open-Meteo Forecast API](https://open-meteo.com/en/docs) |
| River flow | Open-Meteo Flood API (Copernicus GloFAS, ~5 km grid) |
| Air quality | Open-Meteo Air Quality API (Copernicus CAMS) |
| Elevation (10 × 10 grid, 250 m spacing) | Open-Meteo Elevation API (Copernicus DEM GLO-90) |
| Place search | Open-Meteo Geocoding API |
| Naming a GPS fix | BigDataCloud client reverse geocoding, only when you press *Use my location* |

Open-Meteo data is CC BY 4.0, credited in the page footer. Fonts (Barlow Condensed and
Atkinson Hyperlegible, SIL Open Font License) are served from this repository, so the
page loads nothing from third-party CDNs.

## Running it

Needs Node 22 or newer for the tests and the dev server. The site itself has no build step
and no dependencies.

```bash
npm start     # http://localhost:5173
npm test      # hazard engine, terrain, data transforms, AI client
```

Deploy by publishing the repository root as static files.

## Layout

```
index.html            the page, icon sprite and Content-Security-Policy
css/overwatch.css     the design
js/app.js             loads a place and renders everything
js/hazards.js         the hazard engine and THRESHOLDS (pure, tested)
js/terrain.js         slope and contour lines from the elevation grid (pure, tested)
js/data.js            every outside data source, plus pure transforms (tested)
js/context.js         the briefing sent to the Overwatch agent (tested)
js/ai.js              A1A ID sign-in and streaming answers from A1Ai
js/sse.js             stream parser (tested)
js/markdown.js        safe renderer for AI answers (tested)
js/ambience.js        weather particles and ambient sound from the original app
js/weather-codes.js   WMO codes in plain words
test/                 node --test suites
scripts/serve.mjs     local dev server
```

## Known limits

- Thresholds marked *Overwatch default* need local calibration (see above).
- Slope is measured on a 250 m grid, so it describes the hillside, not a single cut bank.
- GloFAS only rates real rivers; small streams fall back to the rain-based flood check.
- Forecast skill drops quickly after a few days. Hazards look 7 days ahead; days 8 to 16
  are shown as indicative.
- There are no push alerts yet. That needs a server and is the natural next piece of Phase 1.

---

Built by egid24abaysen (aba1art). © 2026 A1A. All rights reserved.
