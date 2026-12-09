import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessHazards, levelFor, rollingMax, dryRunAcross, overallLevel, THRESHOLDS,
} from '../js/hazards.js';

// A 30-day past + 16-day future series, like Open-Meteo returns with
// past_days=30&forecast_days=16. Index 30 is today.
const TODAY = 30;
const N = 46;

function series(fill, overrides = {}) {
  const arr = Array(N).fill(fill);
  for (const [i, v] of Object.entries(overrides)) arr[Number(i)] = v;
  return arr;
}

function calmInput(patch = {}) {
  const dates = Array.from({ length: N }, (_, i) => {
    const d = new Date(Date.UTC(2026, 10, 1 + i));
    return d.toISOString().slice(0, 10);
  });
  return {
    dates,
    todayIndex: TODAY,
    daily: {
      precipitation_sum: series(3),
      precipitation_probability_max: series(40),
      weather_code: series(2),
      apparent_temperature_max: series(25),
      temperature_2m_max: series(24),
      wind_gusts_10m_max: series(20),
      relative_humidity_2m_min: series(55),
      et0_fao_evapotranspiration: series(3.5),
      ...patch.daily,
    },
    terrain: patch.terrain === undefined ? { steepestSlopeDeg: 5 } : patch.terrain,
    river: patch.river === undefined ? null : patch.river,
    air: patch.air === undefined ? null : patch.air,
  };
}

const byId = (hazards, id) => hazards.find((h) => h.id === id);

test('levelFor maps a value onto watch/warning/severe thresholds', () => {
  const t = [30, 50, 100];
  assert.equal(levelFor(10, t), 'clear');
  assert.equal(levelFor(30, t), 'watch');
  assert.equal(levelFor(49.9, t), 'watch');
  assert.equal(levelFor(50, t), 'warning');
  assert.equal(levelFor(100, t), 'severe');
  assert.equal(levelFor(null, t), 'clear');
  assert.equal(levelFor(NaN, t), 'clear');
});

test('rollingMax finds the wettest 3-day window ending in the horizon, including observed days', () => {
  const p = series(0, { 28: 40, 29: 30, 30: 10 }); // yesterday and the day before were wet
  const { value, endIndex } = rollingMax(p, 3, TODAY, TODAY + 6);
  assert.equal(value, 80);
  assert.equal(endIndex, TODAY);
});

test('dryRunAcross counts dry days before and after today as one run', () => {
  const p = series(5);
  for (let i = 22; i <= 35; i++) p[i] = 0.2; // 8 dry days before today, today, 5 after
  assert.equal(dryRunAcross(p, TODAY), 14);
});

test('dryRunAcross is zero when today is wet', () => {
  const p = series(0, { [TODAY]: 12 });
  assert.equal(dryRunAcross(p, TODAY), 0);
});

test('a calm week is clear across the board', () => {
  const hazards = assessHazards(calmInput());
  for (const h of hazards) assert.equal(h.level, 'clear', `${h.id} should be clear`);
  assert.equal(overallLevel(hazards), 'clear');
});

test('heavy rain: 62 mm on day 3 is a warning dated to that day', () => {
  const input = calmInput({ daily: { precipitation_sum: series(3, { [TODAY + 3]: 62 }) } });
  const h = byId(assessHazards(input), 'heavy-rain');
  assert.equal(h.level, 'warning');
  assert.equal(h.date, input.dates[TODAY + 3]);
  assert.match(h.metric, /62 mm/);
});

test('heavy rain beyond the 7-day horizon is ignored', () => {
  const input = calmInput({ daily: { precipitation_sum: series(3, { [TODAY + 10]: 150 }) } });
  assert.equal(byId(assessHazards(input), 'heavy-rain').level, 'clear');
});

test('flooding rises with 3-day rain totals', () => {
  const input = calmInput({ daily: { precipitation_sum: series(3, { [TODAY + 1]: 40, [TODAY + 2]: 40, [TODAY + 3]: 30 }) } });
  assert.equal(byId(assessHazards(input), 'flooding').level, 'warning'); // 110 mm in 3 days
});

test('flooding rises when the river is forecast far above its recent normal', () => {
  const input = calmInput({ river: { baselineM3s: 20, peakM3s: 70, peakDate: '2026-12-05' } });
  const h = byId(assessHazards(input), 'flooding');
  assert.equal(h.level, 'warning'); // 3.5x normal
  assert.equal(h.date, '2026-12-05');
});

test('a tiny stream is not rated by the river model', () => {
  const input = calmInput({ river: { baselineM3s: 0.5, peakM3s: 4, peakDate: '2026-12-05' } });
  const h = byId(assessHazards(input), 'flooding');
  assert.equal(h.level, 'clear');
  assert.ok(h.why.some((w) => /too small/i.test(w)));
});

test('landslide needs both slope and rain', () => {
  const wet = { precipitation_sum: series(3, { [TODAY]: 40, [TODAY + 1]: 50 }) }; // 93 mm in 3 days
  assert.equal(byId(assessHazards(calmInput({ daily: wet, terrain: { steepestSlopeDeg: 4 } })), 'landslide').level, 'clear');
  assert.equal(byId(assessHazards(calmInput({ daily: wet, terrain: { steepestSlopeDeg: 12 } })), 'landslide').level, 'watch');
  assert.equal(byId(assessHazards(calmInput({ daily: wet, terrain: { steepestSlopeDeg: 18 } })), 'landslide').level, 'warning');
});

test('landslide thresholds drop when the ground is already soaked', () => {
  // 64 mm over 3 days on a 16° slope: a watch on dry ground...
  const forecast = { [TODAY]: 30, [TODAY + 1]: 30 };
  const dryGround = calmInput({ daily: { precipitation_sum: series(0, { ...forecast, [TODAY + 2]: 4 }) }, terrain: { steepestSlopeDeg: 16 } });
  assert.equal(byId(assessHazards(dryGround), 'landslide').level, 'watch');
  // ...but a warning after 120 mm in the previous two weeks.
  const soaked = { ...forecast, [TODAY + 2]: 4 };
  for (let i = TODAY - 14; i < TODAY - 2; i++) soaked[i] = 10;
  const wetGround = calmInput({ daily: { precipitation_sum: series(0, soaked) }, terrain: { steepestSlopeDeg: 16 } });
  assert.equal(byId(assessHazards(wetGround), 'landslide').level, 'warning');
});

test('landslide without terrain data is marked unavailable, not clear-by-omission', () => {
  const h = byId(assessHazards(calmInput({ terrain: null })), 'landslide');
  assert.equal(h.available, false);
});

test('thunderstorm with hail is a warning; plain thunderstorm a watch', () => {
  const storm = calmInput({ daily: { weather_code: series(2, { [TODAY + 2]: 95 }) } });
  assert.equal(byId(assessHazards(storm), 'thunderstorm').level, 'watch');
  const hail = calmInput({ daily: { weather_code: series(2, { [TODAY + 1]: 95, [TODAY + 4]: 96 }) } });
  const h = byId(assessHazards(hail), 'thunderstorm');
  assert.equal(h.level, 'warning');
  assert.equal(h.date, hail.dates[TODAY + 4]);
});

test('strong wind uses the gust maximum', () => {
  const input = calmInput({ daily: { wind_gusts_10m_max: series(20, { [TODAY + 2]: 80 }) } });
  assert.equal(byId(assessHazards(input), 'wind').level, 'warning');
});

test('heat uses the feels-like maximum', () => {
  const input = calmInput({ daily: { apparent_temperature_max: series(25, { [TODAY]: 40 }) } });
  assert.equal(byId(assessHazards(input), 'heat').level, 'warning');
});

test('dry spell counts consecutive dry days', () => {
  const p = series(0); // nothing for 46 days
  const h = byId(assessHazards(calmInput({ daily: { precipitation_sum: p } })), 'dry-spell');
  assert.equal(h.level, 'severe');
  assert.match(h.metric, /at least/i); // the run fills the whole record
});

test('fire weather needs hot, dry and windy together', () => {
  const hdw = {
    temperature_2m_max: series(24, { [TODAY + 1]: 33 }),
    relative_humidity_2m_min: series(55, { [TODAY + 1]: 18 }),
    wind_gusts_10m_max: series(20, { [TODAY + 1]: 42 }),
  };
  assert.equal(byId(assessHazards(calmInput({ daily: hdw })), 'fire-weather').level, 'warning');
  const hotOnly = { temperature_2m_max: series(34) };
  assert.equal(byId(assessHazards(calmInput({ daily: hotOnly })), 'fire-weather').level, 'clear');
});

test('fire weather is raised a level after two dry weeks', () => {
  const daily = {
    precipitation_sum: series(0),
    temperature_2m_max: series(24, { [TODAY + 1]: 29 }),
    relative_humidity_2m_min: series(55, { [TODAY + 1]: 28 }),
    wind_gusts_10m_max: series(20, { [TODAY + 1]: 32 }),
  };
  assert.equal(byId(assessHazards(calmInput({ daily })), 'fire-weather').level, 'warning');
});

test('air quality compares daily mean PM2.5 with WHO 2021 levels', () => {
  const air = { days: [{ date: '2026-12-01', meanPm25: 20 }, { date: '2026-12-02', meanPm25: 80 }] };
  const h = byId(assessHazards(calmInput({ air })), 'air');
  assert.equal(h.level, 'warning');
  assert.equal(h.date, '2026-12-02');
  assert.ok(h.why.some((w) => /WHO/.test(w)));
});

test('hazards are sorted worst first and every one explains itself', () => {
  const input = calmInput({
    daily: {
      precipitation_sum: series(3, { [TODAY + 1]: 120 }),
      wind_gusts_10m_max: series(20, { [TODAY + 2]: 55 }),
    },
  });
  const hazards = assessHazards(input);
  assert.equal(hazards[0].level, 'severe');
  assert.equal(overallLevel(hazards), 'severe');
  for (const h of hazards) {
    assert.ok(h.why.length > 0, `${h.id} has reasons`);
    assert.ok(h.actions.length > 0, `${h.id} has actions`);
  }
});

test('thresholds are exported so the page can show them', () => {
  assert.deepEqual(THRESHOLDS.heavyRainMm, [30, 50, 100]);
});
