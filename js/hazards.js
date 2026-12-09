/**
 * The Overwatch hazard engine.
 *
 * Warnings come from forecast numbers checked against fixed, published
 * thresholds, never from a language model. The model's job (see ai.js) is to
 * explain what these results mean; it does not decide them. A wrong warning
 * costs trust, and a missed one costs more, so every rule here is simple enough
 * to read aloud and every result carries the numbers that produced it.
 *
 * Pure functions only: no DOM, no fetch. Tested in test/hazards.test.js.
 */

export const LEVELS = ['clear', 'watch', 'warning', 'severe'];
const RANK = Object.fromEntries(LEVELS.map((l, i) => [l, i]));

/**
 * Every threshold, in one place, as [watch, warning, severe].
 * The README documents where each comes from. Change them here and the page,
 * the AI context and the tests all follow.
 */
export const THRESHOLDS = {
  /** Hazards look 7 days ahead; forecast skill drops quickly after that. */
  horizonDays: 7,
  /** Rain in one day, mm. */
  heavyRainMm: [30, 50, 100],
  /** Rain over any 3 days in a row, mm (observed days count toward early windows). */
  rain3DayMm: [60, 100, 150],
  /** Forecast river peak as a multiple of its 90-day median. */
  riverRatio: [2, 3, 5],
  /** Below this the grid cell has no real river and GloFAS is not meaningful. */
  riverMinBaselineM3s: 5,
  /** Landslides need rain and slope together. */
  landslideRain3DayMm: [50, 80, 120],
  landslideSlopeDeg: [10, 15, 20],
  /** Ground that took this much rain in the last 14 days is already soaked... */
  landslideSoakedMm14: 100,
  /** ...and the rain thresholds above are multiplied by this. */
  landslideSoakedFactor: 0.75,
  /** Daily maximum wind gust, km/h (Beaufort 7 / 9 / 10-11). */
  gustKmh: [50, 75, 100],
  /** Daily maximum feels-like temperature, degrees C (NOAA heat-index bands). */
  feelsLikeC: [32, 39, 52],
  /** Days in a row with less than dryDayMm of rain. */
  dryDays: [10, 20, 30],
  dryDayMm: 1,
  /** Hot, dry and windy on the same day. */
  fire: {
    watch: { tempC: 28, humidityPct: 30, gustKmh: 30 },
    warning: { tempC: 32, humidityPct: 20, gustKmh: 40 },
    severe: { tempC: 35, humidityPct: 15, gustKmh: 50 },
    /** After this many dry days, fuels are dry: a watch becomes a warning. */
    dryDaysRaise: 14,
  },
  /** Daily mean PM2.5, ug/m3 (WHO 2021: interim target 3, interim target 1, twice IT-1). */
  pm25: [37.5, 75, 150],
  /** WHO 2021 24-hour air-quality guideline for PM2.5. */
  pm25Guideline: 15,
};

const ACTIONS = {
  'heavy-rain': [
    'Clear drainage ditches and gutters before the rain arrives.',
    'Store harvested crops and seed off the ground and under cover.',
    'Do not walk or drive through moving water.',
  ],
  flooding: [
    'Know your route to higher ground and agree it with your family.',
    'Move livestock, tools and stored food away from riverbanks and valley floors.',
    'Never cross a flooded bridge or a fast-flowing stream.',
  ],
  landslide: [
    'Watch for new cracks in the ground or walls, tilting trees and muddy springs.',
    'During intense rain, stay away from the foot of steep slopes and cut banks.',
    'If the ground starts to move, leave across the slope, not straight down it.',
  ],
  thunderstorm: [
    'When you hear thunder, go inside a solid building or a closed vehicle.',
    'Do not shelter under a lone tree or stay in open fields or on water.',
    'Hail can strip crops: protect nurseries and young seedlings where you can.',
  ],
  wind: [
    'Tie down roofing sheets and loose materials.',
    'Stay clear of large trees and power lines during gusts.',
    'Stake or support tall crops such as bananas and maize.',
  ],
  heat: [
    'Drink water often and rest in the shade during the hottest hours.',
    'Check on older people, young children and anyone working outdoors.',
    'Give livestock shade and extra water.',
  ],
  'dry-spell': [
    'Mulch around crops to keep moisture in the soil.',
    'Save water: harvest roof runoff and fix leaking pipes and tanks.',
    'Wait for steady rain before planting seed that needs moist soil.',
  ],
  'fire-weather': [
    'Do not burn crop residue or clear land with fire.',
    'Keep a cleared strip around homes, stores and forest edges.',
    'Report smoke early to local authorities.',
  ],
  air: [
    'Limit hard outdoor work when the air is worst.',
    'People with asthma or heart conditions should keep medicine close.',
    'Avoid burning rubbish or crop residue, which adds to the problem.',
  ],
};

const NAMES = {
  'heavy-rain': 'Heavy rain',
  flooding: 'Flooding',
  landslide: 'Landslide',
  thunderstorm: 'Thunderstorm and hail',
  wind: 'Strong wind',
  heat: 'Heat',
  'dry-spell': 'Dry spell',
  'fire-weather': 'Fire weather',
  air: 'Air quality',
};

const ORDER = Object.keys(NAMES);

// ── Small helpers (exported for tests) ──────────────────────────────────────

/** Map a value onto [watch, warning, severe]. Missing values are clear. */
export function levelFor(value, [watch, warning, severe]) {
  if (value == null || Number.isNaN(value)) return 'clear';
  if (value >= severe) return 'severe';
  if (value >= warning) return 'warning';
  if (value >= watch) return 'watch';
  return 'clear';
}

const worse = (a, b) => (RANK[b] > RANK[a] ? b : a);

/**
 * The largest sum over `width` consecutive days, for windows ending between
 * `fromIndex` and `toIndex`. Early windows reach back into observed days, which
 * is the point: rain that already fell still counts.
 */
export function rollingMax(values, width, fromIndex, toIndex) {
  let best = { value: null, endIndex: null };
  for (let end = fromIndex; end <= Math.min(toIndex, values.length - 1); end++) {
    let sum = 0;
    let seen = 0;
    for (let i = end - width + 1; i <= end; i++) {
      if (i < 0 || values[i] == null) continue;
      sum += values[i];
      seen++;
    }
    if (seen === 0) continue;
    if (best.value == null || sum > best.value) best = { value: sum, endIndex: end };
  }
  return best;
}

/**
 * Length of the run of dry days that passes through today: dry days up to
 * yesterday plus dry days from today onward. Zero if today is wet.
 */
export function dryRunAcross(precip, todayIndex, dryMm = THRESHOLDS.dryDayMm) {
  const dry = (v) => v != null && v < dryMm;
  if (!dry(precip[todayIndex])) return 0;
  let run = 1;
  for (let i = todayIndex - 1; i >= 0 && dry(precip[i]); i--) run++;
  for (let i = todayIndex + 1; i < precip.length && dry(precip[i]); i++) run++;
  return run;
}

function dryRunDetail(precip, todayIndex) {
  const run = dryRunAcross(precip, todayIndex);
  let start = todayIndex;
  while (start - 1 >= 0 && precip[start - 1] != null && precip[start - 1] < THRESHOLDS.dryDayMm) start--;
  return { run, reachesStart: run > 0 && start === 0 };
}

function sumRange(values, from, to) {
  let s = 0;
  for (let i = Math.max(0, from); i <= Math.min(to, values.length - 1); i++) s += values[i] ?? 0;
  return s;
}

/** Index of the maximum value in [from, to], or -1. */
function argMax(values, from, to) {
  let best = -1;
  for (let i = from; i <= Math.min(to, values.length - 1); i++) {
    if (values[i] == null) continue;
    if (best === -1 || values[i] > values[best]) best = i;
  }
  return best;
}

const round = (n, dp = 0) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

const thresholdLine = (unit, [w, wa, s]) =>
  `Overwatch levels: watch from ${w} ${unit}, warning from ${wa} ${unit}, severe from ${s} ${unit}.`;

function hazard(id, level, { date = null, metric, why, available = true }) {
  return { id, name: NAMES[id], level, date, metric, why, actions: ACTIONS[id], available };
}

// ── The assessment ──────────────────────────────────────────────────────────

/**
 * @param {object} input
 * @param {string[]} input.dates   ISO dates, past then future (Open-Meteo daily.time)
 * @param {number} input.todayIndex
 * @param {object} input.daily     Open-Meteo daily arrays aligned with dates
 * @param {{steepestSlopeDeg:number}|null} input.terrain
 * @param {{baselineM3s:number, peakM3s:number, peakDate:string}|null} input.river
 * @param {{days:{date:string, meanPm25:number}[]}|null} input.air
 * @param {(iso:string)=>string} [input.formatDate]  how a date reads in text
 * @returns {object[]} hazards, worst first
 */
export function assessHazards(input) {
  const { dates, todayIndex: t, daily } = input;
  const fmt = input.formatDate ?? ((iso) => iso);
  const end = Math.min(t + THRESHOLDS.horizonDays - 1, dates.length - 1);
  const P = daily.precipitation_sum ?? [];
  const out = [];

  // Heavy rain: the wettest single day ahead.
  {
    const i = argMax(P, t, end);
    const mm = i >= 0 ? P[i] : null;
    const level = levelFor(mm, THRESHOLDS.heavyRainMm);
    const chance = i >= 0 ? daily.precipitation_probability_max?.[i] : null;
    out.push(hazard('heavy-rain', level, {
      date: level === 'clear' ? null : dates[i],
      metric: mm == null ? 'No rain data' : `${round(mm)} mm on ${fmt(dates[i])}`,
      why: [
        mm == null ? 'Rain forecast unavailable.'
          : `The wettest day in the next ${THRESHOLDS.horizonDays} days is ${fmt(dates[i])}, with ${round(mm, 1)} mm forecast${chance != null ? ` (${chance}% chance of rain)` : ''}.`,
        thresholdLine('mm in a day', THRESHOLDS.heavyRainMm),
      ],
    }));
  }

  // Flooding: 3-day rain totals and, where there is a real river, GloFAS flow.
  const rain3 = rollingMax(P, 3, t, end);
  {
    let level = levelFor(rain3.value, THRESHOLDS.rain3DayMm);
    let date = level === 'clear' ? null : dates[rain3.endIndex];
    const why = [
      rain3.value == null ? '3-day rain totals unavailable.'
        : `Up to ${round(rain3.value)} mm over 3 days, ending ${fmt(dates[rain3.endIndex])}. ${thresholdLine('mm in 3 days', THRESHOLDS.rain3DayMm)}`,
    ];
    let metric = rain3.value == null ? 'No rain data' : `${round(rain3.value)} mm in 3 days`;

    const r = input.river;
    if (!r) {
      why.push('River forecast unavailable for this place.');
    } else if (!(r.baselineM3s >= THRESHOLDS.riverMinBaselineM3s)) {
      why.push(`The nearest river cell carries about ${round(r.baselineM3s, 1)} m³/s, too small for the river model to rate. Flash flooding from heavy rain is still possible.`);
    } else {
      const ratio = r.peakM3s / r.baselineM3s;
      const riverLevel = levelFor(ratio, THRESHOLDS.riverRatio);
      why.push(`River flow is forecast to peak at ${round(r.peakM3s)} m³/s on ${fmt(r.peakDate)}, ${round(ratio, 1)} times its 90-day median of ${round(r.baselineM3s)} m³/s. Levels: watch from ${THRESHOLDS.riverRatio[0]}x, warning from ${THRESHOLDS.riverRatio[1]}x, severe from ${THRESHOLDS.riverRatio[2]}x.`);
      if (RANK[riverLevel] > RANK[level]) {
        level = riverLevel;
        date = r.peakDate;
        metric = `River ${round(ratio, 1)}x normal`;
      }
    }
    out.push(hazard('flooding', level, { date, metric, why }));
  }

  // Landslide: steep ground and heavy rain together, sooner on soaked ground.
  {
    const slope = input.terrain?.steepestSlopeDeg;
    if (slope == null) {
      out.push(hazard('landslide', 'clear', {
        metric: 'Terrain unavailable',
        why: ['Terrain data could not be loaded, so landslide risk was not assessed.'],
        available: false,
      }));
    } else {
      const past14 = sumRange(P, t - 14, t - 1);
      const soaked = past14 >= THRESHOLDS.landslideSoakedMm14;
      const factor = soaked ? THRESHOLDS.landslideSoakedFactor : 1;
      const rainT = THRESHOLDS.landslideRain3DayMm.map((v) => v * factor);
      const slopeT = THRESHOLDS.landslideSlopeDeg;
      const r3 = rain3.value ?? 0;
      let level = 'clear';
      if (r3 >= rainT[2] && slope >= slopeT[2]) level = 'severe';
      else if (r3 >= rainT[1] && slope >= slopeT[1]) level = 'warning';
      else if (r3 >= rainT[0] && slope >= slopeT[0]) level = 'watch';

      const why = [
        slope < slopeT[0]
          ? `The ground here is gentle: the steepest slope nearby is ${round(slope)} degrees.`
          : `The steepest slope nearby is ${round(slope)} degrees.`,
        `${round(past14)} mm of rain fell in the last 14 days${soaked ? ', so the soil is already soaked and the rain levels below are lowered by a quarter' : ''}.`,
        `Up to ${round(r3)} mm is expected over 3 days.`,
        `Overwatch levels: watch from ${round(rainT[0])} mm on ${slopeT[0]} degree slopes, warning from ${round(rainT[1])} mm on ${slopeT[1]} degrees, severe from ${round(rainT[2])} mm on ${slopeT[2]} degrees.`,
      ];
      out.push(hazard('landslide', level, {
        date: level === 'clear' ? null : dates[rain3.endIndex],
        metric: `${round(slope)} degree slopes, ${round(r3)} mm in 3 days`,
        why,
      }));
    }
  }

  // Thunderstorm and hail: WMO codes 95 (thunderstorm), 96 and 99 (with hail).
  {
    const codes = daily.weather_code ?? [];
    let level = 'clear';
    let idx = -1;
    for (let i = t; i <= end; i++) {
      const c = codes[i];
      const l = c === 96 || c === 99 ? 'warning' : c === 95 ? 'watch' : 'clear';
      if (RANK[l] > RANK[level]) { level = l; idx = i; }
    }
    out.push(hazard('thunderstorm', level, {
      date: idx >= 0 ? dates[idx] : null,
      metric: level === 'warning' ? `Hail possible ${fmt(dates[idx])}`
        : level === 'watch' ? `Thunderstorms ${fmt(dates[idx])}` : 'None forecast',
      why: [
        level === 'clear' ? `No thunderstorms in the forecast for the next ${THRESHOLDS.horizonDays} days.`
          : `The forecast shows ${level === 'warning' ? 'thunderstorms with hail' : 'thunderstorms'} on ${fmt(dates[idx])}.`,
        'Overwatch levels: watch for a forecast thunderstorm, warning when hail is forecast with it.',
      ],
    }));
  }

  // Wind, heat: the daily maximum against fixed bands.
  for (const [id, key, unit, th] of [
    ['wind', 'wind_gusts_10m_max', 'km/h', THRESHOLDS.gustKmh],
    ['heat', 'apparent_temperature_max', 'C', THRESHOLDS.feelsLikeC],
  ]) {
    const arr = daily[key] ?? [];
    const i = argMax(arr, t, end);
    const v = i >= 0 ? arr[i] : null;
    const level = levelFor(v, th);
    const label = id === 'wind' ? 'Gusts up to' : 'Feels like up to';
    const u = unit === 'C' ? ' degrees C' : ` ${unit}`;
    out.push(hazard(id, level, {
      date: level === 'clear' ? null : dates[i],
      metric: v == null ? 'No data' : `${label} ${round(v)}${unit === 'C' ? '°' : ` ${unit}`}`,
      why: [
        v == null ? 'Forecast unavailable.' : `${label} ${round(v)}${u} on ${fmt(dates[i])}.`,
        thresholdLine(unit === 'C' ? 'degrees C' : unit, th),
      ],
    }));
  }

  // Dry spell: one run of dry days through today, plus the 30-day water balance.
  const { run: dryRun, reachesStart } = dryRunDetail(P, t);
  {
    const level = levelFor(dryRun, THRESHOLDS.dryDays);
    const et0 = daily.et0_fao_evapotranspiration ?? [];
    const rain30 = sumRange(P, t - 30, t - 1);
    const et030 = sumRange(et0, t - 30, t - 1);
    out.push(hazard('dry-spell', level, {
      metric: dryRun === 0 ? 'Rain today' : `${reachesStart ? 'At least ' : ''}${dryRun} dry days in a row`,
      why: [
        dryRun === 0 ? 'Rain is forecast today, so there is no dry run through today.'
          : `${reachesStart ? 'At least ' : ''}${dryRun} days in a row with less than ${THRESHOLDS.dryDayMm} mm of rain, counting forecast days.`,
        `Last 30 days: ${round(rain30)} mm of rain against ${round(et030)} mm of water demand from crops and soil (FAO reference evapotranspiration).`,
        thresholdLine('dry days', THRESHOLDS.dryDays),
      ],
    }));
  }

  // Fire weather: hot, dry and windy on the same day; dry fuels raise a watch.
  {
    const F = THRESHOLDS.fire;
    const T = daily.temperature_2m_max ?? [];
    const H = daily.relative_humidity_2m_min ?? [];
    const G = daily.wind_gusts_10m_max ?? [];
    let level = 'clear';
    let idx = -1;
    for (let i = t; i <= end; i++) {
      const meets = (c) => T[i] >= c.tempC && H[i] <= c.humidityPct && G[i] >= c.gustKmh;
      const l = meets(F.severe) ? 'severe' : meets(F.warning) ? 'warning' : meets(F.watch) ? 'watch' : 'clear';
      if (RANK[l] > RANK[level]) { level = l; idx = i; }
    }
    const raised = level === 'watch' && dryRun >= F.dryDaysRaise;
    if (raised) level = 'warning';
    out.push(hazard('fire-weather', level, {
      date: idx >= 0 ? dates[idx] : null,
      metric: idx >= 0 ? `${round(T[idx])}°, ${round(H[idx])}% humidity, gusts ${round(G[idx])} km/h` : 'Not hot, dry and windy together',
      why: [
        idx >= 0 ? `${fmt(dates[idx])}: ${round(T[idx])} degrees C, humidity down to ${round(H[idx])}%, gusts to ${round(G[idx])} km/h.`
          : `No day in the next ${THRESHOLDS.horizonDays} is hot, dry and windy at once.`,
        ...(raised ? [`Raised to a warning because of ${dryRun} dry days in a row: vegetation is dry.`] : []),
        `Overwatch levels: watch from ${F.watch.tempC} degrees, ${F.watch.humidityPct}% humidity and ${F.watch.gustKmh} km/h gusts; warning from ${F.warning.tempC}, ${F.warning.humidityPct}% and ${F.warning.gustKmh}; severe from ${F.severe.tempC}, ${F.severe.humidityPct}% and ${F.severe.gustKmh}. A watch becomes a warning after ${F.dryDaysRaise} dry days.`,
      ],
    }));
  }

  // Air quality: daily mean PM2.5 against WHO 2021 levels.
  {
    const days = (input.air?.days ?? []).filter((d) => d.date >= dates[t] && d.date <= dates[end] && d.meanPm25 != null);
    if (days.length === 0) {
      out.push(hazard('air', 'clear', {
        metric: 'Air data unavailable',
        why: ['The air-quality forecast could not be loaded for this place.'],
        available: false,
      }));
    } else {
      const worst = days.reduce((a, b) => (b.meanPm25 > a.meanPm25 ? b : a));
      const level = levelFor(worst.meanPm25, THRESHOLDS.pm25);
      const g = THRESHOLDS.pm25Guideline;
      out.push(hazard('air', level, {
        date: level === 'clear' ? null : worst.date,
        metric: `PM2.5 up to ${round(worst.meanPm25)} µg/m³`,
        why: [
          `Fine-particle pollution (PM2.5) averages up to ${round(worst.meanPm25, 1)} µg/m³ on ${fmt(worst.date)}${worst.meanPm25 > g ? `, above the WHO guideline of ${g}` : `, within the WHO guideline of ${g}`}.`,
          `Overwatch levels follow WHO 2021: watch from ${THRESHOLDS.pm25[0]} (interim target 3), warning from ${THRESHOLDS.pm25[1]} (interim target 1), severe from ${THRESHOLDS.pm25[2]} µg/m³.`,
        ],
      }));
    }
  }

  return out.sort((a, b) => RANK[b.level] - RANK[a.level] || ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

/** The worst level among hazards that could be assessed. */
export function overallLevel(hazards) {
  return hazards.filter((h) => h.available).reduce((acc, h) => worse(acc, h.level), 'clear');
}

export const levelRank = (level) => RANK[level];
