import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  gridCoords, slopeStats, slopeClass, contourSegments, contourSet, niceInterval, upsample,
} from '../js/terrain.js';

test('gridCoords centres an n x n grid on the place', () => {
  const { lats, lons } = gridCoords(-1.95, 30.06, 10, 250);
  assert.equal(lats.length, 100);
  const meanLat = lats.reduce((s, v) => s + Number(v), 0) / 100;
  const meanLon = lons.reduce((s, v) => s + Number(v), 0) / 100;
  assert.ok(Math.abs(meanLat + 1.95) < 1e-4);
  assert.ok(Math.abs(meanLon - 30.06) < 1e-4);
  // Rows run south to north.
  assert.ok(Number(lats[90]) > Number(lats[0]));
});

test('a flat grid has no slope', () => {
  const s = slopeStats(Array(100).fill(1500), 10, 250);
  assert.equal(s.steepestSlopeDeg, 0);
  assert.equal(slopeClass(s.steepestSlopeDeg), 'gentle');
});

test('a plane rising 250 m per 250 m step is a 45 degree slope', () => {
  const elev = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) elev.push(1000 + j * 250);
  const s = slopeStats(elev, 10, 250);
  assert.ok(Math.abs(s.steepestSlopeDeg - 45) < 1e-9);
  assert.ok(Math.abs(s.typicalSlopeDeg - 45) < 1e-9);
  assert.equal(s.minM, 1000);
  assert.equal(s.maxM, 1000 + 9 * 250);
});

test('slope classes match the landslide slope thresholds', () => {
  assert.equal(slopeClass(9.9), 'gentle');
  assert.equal(slopeClass(10), 'moderate');
  assert.equal(slopeClass(20), 'steep');
});

test('niceInterval picks the finest round step with at most 18 lines', () => {
  assert.equal(niceInterval(76), 5);
  assert.equal(niceInterval(400), 25);
  assert.equal(niceInterval(3), 1);
  assert.equal(niceInterval(1200), 100);
});

test('bicubic upsampling of a straight ramp stays straight', () => {
  const elev = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) elev.push(j * 10);
  const { grid, m } = upsample(elev, 4, 4);
  for (let x = 0; x < m; x++) assert.ok(Math.abs(grid[5 * m + x] - x * 2.5) < 1e-9);
});

test('upsample keeps the original grid points', () => {
  const elev = [0, 10, 20, 30];
  const { grid, m } = upsample(elev, 2, 4);
  assert.equal(m, 5);
  assert.equal(grid[0], 0);
  assert.equal(grid[4], 10);
  assert.equal(grid[20], 20);
  assert.equal(grid[24], 30);
  assert.equal(grid[2], 5); // halfway along the top edge
});

test('marching squares draws a ring around a hill, at the right height', () => {
  const m = 21;
  const g = new Float64Array(m * m);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) g[y * m + x] = 100 - Math.hypot(x - 10, y - 10) * 10;
  const segs = contourSegments(g, m, 50); // radius 5
  assert.ok(segs.length > 10);
  for (const [x1, y1] of segs) {
    assert.ok(Math.abs(Math.hypot(x1 - 10, y1 - 10) - 5) < 0.3);
  }
});

test('a flat grid has no contour lines', () => {
  assert.equal(contourSegments(new Float64Array(25).fill(7), 5, 5).length, 0);
});

test('contourSet marks every fifth line as an index contour', () => {
  const elev = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) elev.push(1500 + i * 10 + j * 2);
  const set = contourSet(elev, 10);
  assert.ok(set.lines.length >= 5);
  for (const line of set.lines) assert.equal(line.index, line.level % (set.interval * 5) === 0);
});

test('contourSet refuses a grid with gaps rather than drawing a wrong map', () => {
  const elev = Array(100).fill(1500);
  elev[5] = null;
  assert.equal(contourSet(elev, 10), null);
});
