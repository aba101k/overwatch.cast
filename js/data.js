/**
 * Every outside data source Overwatch reads, and the pure transforms that turn
 * their answers into what the hazard engine and the page need.
 *
 * All sources are free and keyless, so nothing secret ships in the page:
 *   Open-Meteo forecast, air quality (CAMS), flood (GloFAS), elevation
 *   (Copernicus DEM GLO-90) and geocoding; BigDataCloud for naming a GPS fix.
 */
import { gridCoords, slopeStats, contourSet, GRID_N, GRID_SPACING_M } from './terrain.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
const FLOOD_URL = 'https://flood-api.open-meteo.com/v1/flood';
const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const REVERSE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';

const DAILY_VARS = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
  'precipitation_sum', 'precipitation_probability_max', 'wind_gusts_10m_max', 'uv_index_max',
  'et0_fao_evapotranspiration', 'relative_humidity_2m_min',
];
const CURRENT_VARS = [
  'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'precipitation',
  'weather_code', 'wind_speed_10m', 'wind_gusts_10m', 'is_day', 'uv_index', 'soil_moisture_3_to_9cm',
];

/** Days of observed history fetched with the forecast, for dry spells and soaked ground. */
export const PAST_DAYS = 30;
export const FORECAST_DAYS = 16;

async function getJson(url, signal, what) {
  let res;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error(`Could not reach the ${what} service. Check your connection.`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.error) {
    throw new Error(`The ${what} service answered ${res.status}${body?.reason ? `: ${body.reason}` : ''}.`);
  }
  return body;
}

// ── Places ──────────────────────────────────────────────────────────────────

export async function searchPlaces(query, signal) {
  const url = `${GEOCODE_URL}?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
  const body = await getJson(url, signal, 'place search');
  // Many places share a name; the district and sector tell them apart.
  return (body.results ?? []).map((r) => ({
    name: r.name,
    region: [...new Set([r.admin3, r.admin2, r.admin1, r.country])].filter((x) => x && x !== r.name).join(', '),
    lat: r.latitude,
    lon: r.longitude,
  }));
}

/** A readable name for a GPS fix. Falls back to coordinates, never fails. */
export async function nameForCoords(lat, lon, signal) {
  try {
    const body = await getJson(`${REVERSE_URL}?latitude=${lat}&longitude=${lon}&localityLanguage=en`, signal, 'place name');
    const name = body.locality || body.city || body.principalSubdivision;
    if (name) {
      return { name, region: [body.principalSubdivision !== name ? body.principalSubdivision : null, body.countryName].filter(Boolean).join(', ') };
    }
  } catch (err) {
    if (err.name === 'AbortError') throw err;
  }
  return { name: 'My location', region: `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
}

// ── Pure transforms (exported for tests) ────────────────────────────────────

/** Index of today's date in Open-Meteo's local daily dates. */
export function todayIndexOf(dates, currentTimeIso) {
  const today = currentTimeIso.slice(0, 10);
  const i = dates.indexOf(today);
  return i >= 0 ? i : Math.min(PAST_DAYS, dates.length - 1);
}

function median(values) {
  const s = values.filter((v) => v != null && !Number.isNaN(v)).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * GloFAS flow at the nearest river cell: the 90-day median as the baseline, and
 * the forecast peak over the next `horizonDays`.
 */
export function riverSummary(json, todayIso, horizonDays = 14) {
  const time = json?.daily?.time ?? [];
  const q = json?.daily?.river_discharge ?? [];
  const past = [];
  let peak = null;
  let peakDate = null;
  const last = addDays(todayIso, horizonDays - 1);
  time.forEach((d, i) => {
    if (d < todayIso) past.push(q[i]);
    else if (d <= last && q[i] != null && (peak == null || q[i] > peak)) { peak = q[i]; peakDate = d; }
  });
  const baseline = median(past);
  if (baseline == null || peak == null) return null;
  return { baselineM3s: baseline, peakM3s: peak, peakDate };
}

/** Mean of hourly values per local date, skipping days with too few hours. */
export function dailyMeans(times, values, minHours = 12) {
  const groups = new Map();
  times.forEach((t, i) => {
    const v = values[i];
    if (v == null) return;
    const d = t.slice(0, 10);
    const g = groups.get(d) ?? { sum: 0, n: 0 };
    g.sum += v;
    g.n += 1;
    groups.set(d, g);
  });
  return [...groups.entries()]
    .filter(([, g]) => g.n >= minHours)
    .map(([date, g]) => ({ date, meanPm25: g.sum / g.n }));
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Water and soil readings for the Land and water panel. */
export function landSummary(forecast, todayIndex) {
  const P = forecast.daily.precipitation_sum;
  const E = forecast.daily.et0_fao_evapotranspiration;
  let rain30 = 0;
  let et030 = 0;
  for (let i = Math.max(0, todayIndex - 30); i < todayIndex; i++) {
    rain30 += P[i] ?? 0;
    et030 += E[i] ?? 0;
  }
  return {
    rain30,
    et030,
    balance30: rain30 - et030,
    soilMoisture: forecast.current?.soil_moisture_3_to_9cm ?? null,
  };
}

/** Rough bands for topsoil moisture (m3/m3) in plain words. A model estimate. */
export function soilClass(v) {
  if (v == null) return null;
  if (v < 0.15) return 'dry';
  if (v <= 0.3) return 'moist';
  return 'wet';
}

// ── Loading a place ─────────────────────────────────────────────────────────

async function loadForecast(lat, lon, signal) {
  const url = `${FORECAST_URL}?latitude=${lat}&longitude=${lon}`
    + `&current=${CURRENT_VARS.join(',')}&daily=${DAILY_VARS.join(',')}`
    + `&past_days=${PAST_DAYS}&forecast_days=${FORECAST_DAYS}&timezone=auto`;
  return getJson(url, signal, 'weather');
}

async function loadTerrain(lat, lon, signal) {
  const { lats, lons } = gridCoords(lat, lon);
  const body = await getJson(`${ELEVATION_URL}?latitude=${lats.join(',')}&longitude=${lons.join(',')}`, signal, 'elevation');
  const elev = body.elevation;
  if (!Array.isArray(elev) || elev.length !== GRID_N * GRID_N) throw new Error('The elevation service returned an incomplete grid.');
  const stats = slopeStats(elev);
  if (!stats) throw new Error('The elevation grid had no usable points.');
  return { ...stats, contours: contourSet(elev), spacingM: GRID_SPACING_M, n: GRID_N };
}

async function loadRiver(lat, lon, todayIso, signal) {
  const url = `${FLOOD_URL}?latitude=${lat}&longitude=${lon}&daily=river_discharge&past_days=90&forecast_days=30`;
  return riverSummary(await getJson(url, signal, 'river forecast'), todayIso);
}

async function loadAir(lat, lon, signal) {
  const url = `${AIR_URL}?latitude=${lat}&longitude=${lon}&hourly=pm2_5&current=pm2_5,european_aqi&forecast_days=5&timezone=auto`;
  const body = await getJson(url, signal, 'air quality');
  return { days: dailyMeans(body.hourly?.time ?? [], body.hourly?.pm2_5 ?? []), current: body.current ?? null };
}

/**
 * Everything for one place. The forecast is required; the rest are optional,
 * and a failure in one is reported rather than hidden.
 */
export async function loadPlace(lat, lon, signal) {
  const forecast = await loadForecast(lat, lon, signal);
  const todayIndex = todayIndexOf(forecast.daily.time, forecast.current.time);
  const todayIso = forecast.daily.time[todayIndex];

  const [terrain, river, air] = await Promise.allSettled([
    loadTerrain(lat, lon, signal),
    loadRiver(lat, lon, todayIso, signal),
    loadAir(lat, lon, signal),
  ]);
  const value = (r) => (r.status === 'fulfilled' ? r.value : null);
  const errors = [terrain, river, air]
    .filter((r) => r.status === 'rejected' && r.reason?.name !== 'AbortError')
    .map((r) => r.reason.message);
  if ([terrain, river, air].some((r) => r.status === 'rejected' && r.reason?.name === 'AbortError')) {
    throw new DOMException('Aborted', 'AbortError');
  }
  return { forecast, todayIndex, terrain: value(terrain), river: value(river), air: value(air), errors };
}
