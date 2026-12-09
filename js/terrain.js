/**
 * Terrain from a small elevation grid: slope figures for the landslide check,
 * and contour lines for the map at the top of the page.
 *
 * One Open-Meteo elevation call (Copernicus DEM GLO-90) returns a GRID_N x GRID_N
 * grid centred on the place. Rows run south to north, columns west to east.
 *
 * Pure functions only. Tested in test/terrain.test.js.
 */

export const GRID_N = 10;
export const GRID_SPACING_M = 250;
const M_PER_DEG_LAT = 111_320;

/** Coordinates for the grid, row-major, as fixed-precision strings for the API. */
export function gridCoords(lat, lon, n = GRID_N, spacingM = GRID_SPACING_M) {
  const dLat = spacingM / M_PER_DEG_LAT;
  const dLon = spacingM / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  const lats = [];
  const lons = [];
  const mid = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      lats.push((lat + (i - mid) * dLat).toFixed(5));
      lons.push((lon + (j - mid) * dLon).toFixed(5));
    }
  }
  return { lats, lons };
}

/**
 * Slope over each 2x2 block of the grid (one grid step, ~250 m across).
 * `steepest` is what the landslide rule uses; `typical` is the median.
 */
export function slopeStats(elev, n = GRID_N, spacingM = GRID_SPACING_M) {
  const at = (i, j) => elev[i * n + j];
  const slopes = [];
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const z00 = at(i, j), z01 = at(i, j + 1), z10 = at(i + 1, j), z11 = at(i + 1, j + 1);
      if ([z00, z01, z10, z11].some((z) => z == null || Number.isNaN(z))) continue;
      const dzdx = (z01 - z00 + (z11 - z10)) / (2 * spacingM);
      const dzdy = (z10 - z00 + (z11 - z01)) / (2 * spacingM);
      slopes.push((Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI);
    }
  }
  if (slopes.length === 0) return null;
  const sorted = [...slopes].sort((a, b) => a - b);
  const valid = elev.filter((z) => z != null && !Number.isNaN(z));
  return {
    steepestSlopeDeg: sorted[sorted.length - 1],
    typicalSlopeDeg: sorted[Math.floor(sorted.length / 2)],
    minM: Math.min(...valid),
    maxM: Math.max(...valid),
  };
}

/** Plain-language class for a slope, matching the landslide slope thresholds. */
export function slopeClass(deg) {
  if (deg >= 20) return 'steep';
  if (deg >= 10) return 'moderate';
  return 'gentle';
}

/** Catmull-Rom weight blend of four samples at t in [0, 1]. */
function cubic(p0, p1, p2, p3, t) {
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
}

/**
 * Bicubic (Catmull-Rom) upsampling, so contour lines curve the way hillsides
 * do instead of kinking at every grid cell. Passes through every original point.
 */
export function upsample(elev, n, factor) {
  const m = (n - 1) * factor + 1;
  const out = new Float64Array(m * m);
  // One step past an edge, extend the slope linearly rather than flattening it.
  const raw = (i, j) => elev[i * n + j];
  const col = (i, j) => (j < 0 ? 2 * raw(i, 0) - raw(i, 1) : j > n - 1 ? 2 * raw(i, n - 1) - raw(i, n - 2) : raw(i, j));
  const at = (i, j) => (i < 0 ? 2 * col(0, j) - col(1, j) : i > n - 1 ? 2 * col(n - 1, j) - col(n - 2, j) : col(i, j));
  for (let y = 0; y < m; y++) {
    const gy = y / factor;
    const i = Math.min(Math.floor(gy), n - 2);
    const fy = gy - i;
    for (let x = 0; x < m; x++) {
      const gx = x / factor;
      const j = Math.min(Math.floor(gx), n - 2);
      const fx = gx - j;
      const rows = [-1, 0, 1, 2].map((di) => cubic(at(i + di, j - 1), at(i + di, j), at(i + di, j + 1), at(i + di, j + 2), fx));
      out[y * m + x] = cubic(rows[0], rows[1], rows[2], rows[3], fy);
    }
  }
  return { grid: out, m };
}

/** The finest round contour interval that keeps the map to 18 lines or fewer. */
export function niceInterval(range) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500];
  return steps.find((s) => range / s <= 18) ?? 1000;
}

/**
 * Marching squares for one level. Returns segments [x1, y1, x2, y2] in grid
 * units, where y grows with the row index (south to north).
 */
export function contourSegments(g, m, level) {
  const segs = [];
  const lerp = (v1, v2) => (level - v1) / (v2 - v1);
  for (let y = 0; y < m - 1; y++) {
    for (let x = 0; x < m - 1; x++) {
      const a = g[y * m + x];
      const b = g[y * m + x + 1];
      const c = g[(y + 1) * m + x + 1];
      const d = g[(y + 1) * m + x];
      let idx = 0;
      if (a >= level) idx |= 8;
      if (b >= level) idx |= 4;
      if (c >= level) idx |= 2;
      if (d >= level) idx |= 1;
      if (idx === 0 || idx === 15) continue;

      const top = () => [x + lerp(a, b), y];
      const right = () => [x + 1, y + lerp(b, c)];
      const bottom = () => [x + lerp(d, c), y + 1];
      const left = () => [x, y + lerp(a, d)];
      const seg = (p, q) => segs.push([p[0], p[1], q[0], q[1]]);
      const centreHigh = (a + b + c + d) / 4 >= level;

      switch (idx) {
        case 1: case 14: seg(left(), bottom()); break;
        case 2: case 13: seg(bottom(), right()); break;
        case 3: case 12: seg(left(), right()); break;
        case 4: case 11: seg(top(), right()); break;
        case 6: case 9: seg(top(), bottom()); break;
        case 7: case 8: seg(left(), top()); break;
        case 5:
          if (centreHigh) { seg(left(), top()); seg(bottom(), right()); }
          else { seg(top(), right()); seg(left(), bottom()); }
          break;
        case 10:
          if (centreHigh) { seg(top(), right()); seg(left(), bottom()); }
          else { seg(left(), top()); seg(bottom(), right()); }
          break;
        default: break;
      }
    }
  }
  return segs;
}

/**
 * Every contour line for a grid. Every fifth line is an index contour, drawn
 * heavier, as on a survey map.
 */
export function contourSet(elev, n = GRID_N, factor = 6) {
  const valid = elev.filter((z) => z != null && !Number.isNaN(z));
  if (valid.length !== elev.length) return null;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const interval = niceInterval(Math.max(max - min, 1));
  const { grid, m } = upsample(elev, n, factor);
  const lines = [];
  for (let level = Math.ceil(min / interval) * interval; level <= max; level += interval) {
    lines.push({ level, index: level % (interval * 5) === 0, segs: contourSegments(grid, m, level) });
  }
  return { interval, m, lines, min, max };
}
