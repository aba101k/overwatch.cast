/**
 * The briefing Overwatch sends to the A1Ai Overwatch agent with the first
 * question about a place.
 *
 * A1Ai drops client `system` messages (the agent's own prompt always wins), so
 * this travels at the top of the first user message. It gives the agent the
 * same numbers the page shows, so its answer explains the page instead of
 * contradicting it.
 */
import { slopeClass } from './terrain.js';

const r = (n, dp = 0) => (n == null ? 'n/a' : (Math.round(n * 10 ** dp) / 10 ** dp).toString());

export function buildContext({ place, forecast, todayIndex, hazards, terrain, land }) {
  const d = forecast.daily;
  const c = forecast.current;
  const lines = [];
  lines.push('[Overwatch dashboard context. The user can see these numbers on screen.]');
  lines.push(`Place: ${place.name}${place.region ? `, ${place.region}` : ''} (lat ${r(place.lat, 3)}, lon ${r(place.lon, 3)}), elevation ${r(forecast.elevation)} m, timezone ${forecast.timezone}.`);
  lines.push(`Now (${c.time} local): ${r(c.temperature_2m, 1)} C, feels like ${r(c.apparent_temperature, 1)} C, humidity ${r(c.relative_humidity_2m)}%, wind ${r(c.wind_speed_10m)} km/h gusting ${r(c.wind_gusts_10m)}, UV ${r(c.uv_index, 1)}.`);
  if (terrain) {
    lines.push(`Terrain within about 1 km: ${r(terrain.minM)} to ${r(terrain.maxM)} m; steepest slope ${r(terrain.steepestSlopeDeg)} degrees (${slopeClass(terrain.steepestSlopeDeg)}), typical ${r(terrain.typicalSlopeDeg)} degrees.`);
  }
  if (land) {
    lines.push(`Last 30 days: ${r(land.rain30)} mm rain vs ${r(land.et030)} mm reference evapotranspiration (balance ${r(land.balance30)} mm). Topsoil moisture ${r(land.soilMoisture, 2)} m3/m3.`);
  }
  lines.push('Next 7 days (date: rain mm, max/min C, gusts km/h, conditions code):');
  for (let i = todayIndex; i < Math.min(todayIndex + 7, d.time.length); i++) {
    lines.push(`- ${d.time[i]}: ${r(d.precipitation_sum[i], 1)} mm (${r(d.precipitation_probability_max[i])}%), ${r(d.temperature_2m_max[i])}/${r(d.temperature_2m_min[i])}, gusts ${r(d.wind_gusts_10m_max[i])}, WMO ${d.weather_code[i]}`);
  }
  lines.push('Overwatch rule-based hazard levels (clear / watch / warning / severe):');
  for (const h of hazards) {
    lines.push(`- ${h.name}: ${h.available ? h.level : 'not assessed'}${h.date ? ` (${h.date})` : ''}. ${h.metric}.`);
  }
  lines.push('These levels come from fixed thresholds on open model data; they are not official warnings. Explain them, do not overrule them; if you disagree, say why and point to the national meteorological service.');
  lines.push('[End of context. The question follows.]');
  return lines.join('\n');
}
