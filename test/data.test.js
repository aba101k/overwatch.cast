import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayIndexOf, riverSummary, dailyMeans, addDays, landSummary, soilClass } from '../js/data.js';
import { conditionFor, iconFor } from '../js/weather-codes.js';

test('todayIndexOf finds the local date of the current reading', () => {
  assert.equal(todayIndexOf(['2026-12-07', '2026-12-08', '2026-12-09'], '2026-12-08T23:45'), 1);
});

test('riverSummary compares the forecast peak with the 90-day median', () => {
  const json = {
    daily: {
      time: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-30'],
      river_discharge: [10, 30, 20, 15, 60, 500],
    },
  };
  const r = riverSummary(json, '2026-12-04');
  assert.deepEqual(r, { baselineM3s: 20, peakM3s: 60, peakDate: '2026-12-05' }); // the 30th is past the horizon
});

test('riverSummary returns null without history', () => {
  assert.equal(riverSummary({ daily: { time: ['2026-12-04'], river_discharge: [5] } }, '2026-12-04'), null);
});

test('dailyMeans averages each local day and drops partial ones', () => {
  const times = [];
  const values = [];
  for (let h = 0; h < 24; h++) { times.push(`2026-12-09T${String(h).padStart(2, '0')}:00`); values.push(10 + (h % 2) * 10); }
  for (let h = 0; h < 5; h++) { times.push(`2026-12-10T0${h}:00`); values.push(99); }
  assert.deepEqual(dailyMeans(times, values), [{ date: '2026-12-09', meanPm25: 15 }]);
});

test('addDays crosses month ends', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
});

test('landSummary totals the 30 days before today', () => {
  const P = Array(46).fill(2);
  const E = Array(46).fill(3);
  const s = landSummary({ daily: { precipitation_sum: P, et0_fao_evapotranspiration: E }, current: { soil_moisture_3_to_9cm: 0.33 } }, 30);
  assert.equal(s.rain30, 60);
  assert.equal(s.et030, 90);
  assert.equal(s.balance30, -30);
  assert.equal(soilClass(s.soilMoisture), 'wet');
});

test('weather codes map to conditions and icons', () => {
  assert.equal(conditionFor(0), 'Clear');
  assert.equal(conditionFor(63), 'Rain');
  assert.equal(conditionFor(81), 'Rain');
  assert.equal(conditionFor(96), 'Thunderstorm');
  assert.equal(conditionFor(45), 'Fog');
  assert.equal(iconFor(0, false), 'moon');
  assert.equal(iconFor(95, true), 'storm');
});
