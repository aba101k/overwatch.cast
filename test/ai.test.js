import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSseParser } from '../js/sse.js';
import { renderMarkdown, escapeHtml } from '../js/markdown.js';
import { buildContext } from '../js/context.js';

test('SSE parser reassembles events split across chunks', () => {
  const events = [];
  const p = createSseParser((e) => events.push(e));
  assert.equal(p.push('data: {"type":"text","del'), false);
  assert.equal(p.push('ta":"Hel"}\n\n: ping\n\ndata: {"type":"text","delta":"lo"}\n'), false);
  assert.equal(p.push('\ndata: [DONE]\n\n'), true);
  assert.deepEqual(events.map((e) => e.delta), ['Hel', 'lo']);
});

test('SSE parser skips malformed frames instead of failing', () => {
  const events = [];
  const p = createSseParser((e) => events.push(e));
  p.push('data: {not json}\ndata: {"type":"done"}\n');
  assert.deepEqual(events, [{ type: 'done' }]);
});

test('markdown escapes everything the model sends', () => {
  const html = renderMarkdown('<script>alert(1)</script> **bold** <img src=x onerror=alert(1)>');
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('<strong>bold</strong>'));
});

test('markdown only links http(s) URLs', () => {
  assert.ok(renderMarkdown('[ok](https://www.meteorwanda.gov.rw)').includes('href="https://www.meteorwanda.gov.rw"'));
  assert.ok(!renderMarkdown('[bad](javascript:alert(1))').includes('href'));
});

test('markdown cannot break out of a link attribute', () => {
  const html = renderMarkdown('[x](https://a.b/"onmouseover="alert(1))');
  assert.ok(!/href="[^"]*"onmouseover/.test(html));
});

test('markdown renders lists, headings and tables', () => {
  const html = renderMarkdown('## Plan\n- one\n- two\n\n| Day | Rain |\n|---|---|\n| Thu | 62 mm |');
  assert.ok(html.includes('<h4>Plan</h4>'));
  assert.ok(html.includes('<ul><li>one</li><li>two</li></ul>'));
  assert.ok(html.includes('<td>62 mm</td>'));
});

test('escapeHtml covers quotes', () => {
  assert.equal(escapeHtml(`"'<>&`), '&quot;&#39;&lt;&gt;&amp;');
});

test('the AI context carries the place, the hazard levels and the disclaimer', () => {
  const n = 46;
  const arr = (v) => Array(n).fill(v);
  const forecast = {
    elevation: 1510,
    timezone: 'Africa/Kigali',
    current: { time: '2026-12-09T10:00', temperature_2m: 21, apparent_temperature: 22, relative_humidity_2m: 60, wind_speed_10m: 8, wind_gusts_10m: 20, uv_index: 7 },
    daily: {
      time: Array.from({ length: n }, (_, i) => `d${i}`),
      precipitation_sum: arr(2), precipitation_probability_max: arr(30), temperature_2m_max: arr(26),
      temperature_2m_min: arr(15), wind_gusts_10m_max: arr(25), weather_code: arr(2),
    },
  };
  const text = buildContext({
    place: { name: 'Kigali', region: 'Rwanda', lat: -1.944, lon: 30.062 },
    forecast,
    todayIndex: 30,
    hazards: [{ name: 'Landslide', level: 'warning', available: true, date: 'd33', metric: '24 degree slopes' }],
    terrain: { minM: 1400, maxM: 1600, steepestSlopeDeg: 24, typicalSlopeDeg: 11 },
    land: { rain30: 120, et030: 100, balance30: 20, soilMoisture: 0.31 },
  });
  assert.match(text, /Kigali, Rwanda/);
  assert.match(text, /Landslide: warning \(d33\)/);
  assert.match(text, /steep/);
  assert.match(text, /not official warnings/);
  assert.equal(text.split('\n').filter((l) => l.startsWith('- d')).length, 7);
});
