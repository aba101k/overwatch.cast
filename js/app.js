/**
 * Overwatch Cloud, Phase 1: the page.
 *
 * Loads a place, runs the hazard engine, draws the terrain, and wires up
 * Overwatch AI. Everything with numbers lives in the pure modules; this file
 * turns their results into DOM. Text from outside sources (place names, AI
 * answers) only ever enters the page as text nodes or through the escaping
 * Markdown renderer.
 */
import { DEFAULT_PLACE, OFFICIAL_SERVICE } from './config.js';
import { loadPlace, searchPlaces, nameForCoords, landSummary, soilClass } from './data.js';
import { assessHazards, overallLevel, dryRunAcross, THRESHOLDS } from './hazards.js';
import { slopeClass } from './terrain.js';
import { describe, conditionFor, iconFor } from './weather-codes.js';
import { buildContext } from './context.js';
import { renderMarkdown } from './markdown.js';
import * as ai from './ai.js';
import { Ambience } from './ambience.js';

// ── Tiny DOM helpers ────────────────────────────────────────────────────────

const $ = (sel) => document.querySelector(sel);
const SVG_NS = 'http://www.w3.org/2000/svg';

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function icon(id, cls = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${id}`);
  svg.append(use);
  return svg;
}

const round = (n, dp = 0) => (n == null ? '–' : (Math.round(n * 10 ** dp) / 10 ** dp).toLocaleString('en-GB'));
const LEVEL_WORD = { clear: 'Clear', watch: 'Watch', warning: 'Warning', severe: 'Severe' };

// ── Dates ───────────────────────────────────────────────────────────────────

const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekdayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const asDate = (iso) => new Date(`${iso}T00:00:00Z`);

/** "Thu 11 Dec". Dates here are local calendar dates, so format them in UTC. */
const fmtDay = (iso) => dayFmt.format(asDate(iso)).replace(',', '');

function relDay(iso) {
  const dates = state.data?.forecast.daily.time;
  const t = state.data?.todayIndex;
  if (dates && iso === dates[t]) return 'Today';
  if (dates && iso === dates[t + 1]) return 'Tomorrow';
  return fmtDay(iso);
}

// ── State ───────────────────────────────────────────────────────────────────

const state = {
  place: null,
  data: null,
  hazards: [],
  land: null,
  loadCtrl: null,
  user: null,
  chat: { placeKey: null, messages: [], ctrl: null },
};

const placeKey = (p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;

// ── Loading a place ─────────────────────────────────────────────────────────

async function showPlace(place) {
  state.loadCtrl?.abort();
  const ctrl = new AbortController();
  state.loadCtrl = ctrl;
  setBusy(true, place);

  try {
    const data = await loadPlace(place.lat, place.lon, ctrl.signal);
    state.place = place;
    state.data = data;
    state.hazards = assessHazards({
      dates: data.forecast.daily.time,
      todayIndex: data.todayIndex,
      daily: data.forecast.daily,
      terrain: data.terrain,
      river: data.river,
      air: data.air,
      formatDate: fmtDay,
    });
    state.land = landSummary(data.forecast, data.todayIndex);
    rememberPlace(place);
    render();
  } catch (err) {
    if (err.name === 'AbortError') return;
    showLoadError(place, err.message);
  } finally {
    if (state.loadCtrl === ctrl) setBusy(false);
  }
}

function setBusy(busy, place) {
  $('#main').setAttribute('aria-busy', String(busy));
  document.body.classList.toggle('loading', busy);
  if (busy && place) {
    setStatus(`Loading ${place.name}…`);
    if (!state.data) {
      $('#place-name').textContent = place.name;
      $('#place-region').textContent = place.region ?? '';
    }
  } else if (!busy) {
    setStatus('');
  }
}

function setStatus(text, isError = false) {
  const el = $('#status');
  el.textContent = text;
  el.classList.toggle('error', isError);
  el.hidden = !text;
}

function showLoadError(place, message) {
  setStatus(`${place.name} could not be loaded. ${message}`, true);
  if (!state.data) {
    $('#verdict').replaceChildren(h('span', null, 'No forecast yet. '),
      h('button', { class: 'link', type: 'button', onclick: () => showPlace(place) }, 'Try again'));
  }
}

function rememberPlace(place) {
  try { localStorage.setItem('overwatch.place', JSON.stringify(place)); } catch { /* not essential */ }
  const url = new URL(location.href);
  url.searchParams.set('lat', place.lat.toFixed(4));
  url.searchParams.set('lon', place.lon.toFixed(4));
  url.searchParams.set('name', place.name);
  if (place.region) url.searchParams.set('region', place.region);
  else url.searchParams.delete('region');
  history.replaceState(null, '', url);
  document.title = `${place.name} | Overwatch Cloud`;
}

function initialPlace() {
  const q = new URLSearchParams(location.search);
  const lat = Number(q.get('lat'));
  const lon = Number(q.get('lon'));
  if (q.has('lat') && q.has('lon') && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    return { name: q.get('name') || 'Shared place', region: q.get('region') || '', lat, lon };
  }
  try {
    const saved = JSON.parse(localStorage.getItem('overwatch.place'));
    if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon) && typeof saved.name === 'string') return saved;
  } catch { /* fall through */ }
  return DEFAULT_PLACE;
}

// ── Rendering ───────────────────────────────────────────────────────────────

function render() {
  const { forecast } = state.data;
  const level = overallLevel(state.hazards);
  document.body.dataset.level = level;
  document.body.classList.toggle('night', !forecast.current.is_day);
  renderHero(level);
  renderHazards();
  renderOutlook();
  renderLand();
  renderAsk();
  drawTerrain();
  ambience.set(conditionFor(forecast.current.weather_code), Boolean(forecast.current.is_day));
  if (state.data.errors.length) {
    $('#data-notes').replaceChildren(h('p', null, `Some data could not be loaded: ${state.data.errors.join(' ')}`));
  } else {
    $('#data-notes').replaceChildren();
  }
}

function renderHero(level) {
  const { forecast, todayIndex: t } = state.data;
  const c = forecast.current;
  const d = forecast.daily;
  $('#place-name').textContent = state.place.name;
  $('#place-region').textContent = state.place.region ?? '';

  const active = state.hazards.filter((x) => x.available && x.level !== 'clear');
  const verdict = $('#verdict');
  verdict.dataset.level = level;
  if (active.length === 0) {
    verdict.replaceChildren(h('span', { class: 'swatch' }), h('span', null, `No hazards expected in the next ${THRESHOLDS.horizonDays} days.`));
  } else {
    const top = active[0];
    verdict.replaceChildren(
      h('span', { class: 'swatch' }),
      h('span', null, h('strong', null, `${LEVEL_WORD[top.level]} for ${top.name.toLowerCase()}`), `: ${top.metric}.`),
      active.length > 1 ? h('a', { href: '#hazards', class: 'more' }, `${active.length - 1} more below`) : null,
    );
  }

  $('#now').replaceChildren(
    h('div', { class: 'now-main' },
      icon(iconFor(c.weather_code, Boolean(c.is_day)), 'icon now-icon'),
      h('span', { class: 'now-temp' }, `${round(c.temperature_2m)}°`),
      h('span', { class: 'now-desc' }, describe(c.weather_code))),
    h('dl', { class: 'now-stats' },
      stat('Feels like', `${round(c.apparent_temperature)}°`),
      stat('Wind', `${round(c.wind_speed_10m)} km/h`),
      stat('Gusts', `${round(c.wind_gusts_10m)} km/h`),
      stat('Humidity', `${round(c.relative_humidity_2m)}%`),
      stat('Rain today', `${round(d.precipitation_sum[t], 1)} mm`),
      stat('UV today', `${round(d.uv_index_max[t])} ${uvWord(d.uv_index_max[t])}`)),
  );

  const tr = state.data.terrain;
  $('#terrain-caption').textContent = tr
    ? `Terrain within about 1 km: ${round(tr.minM)} to ${round(tr.maxM)} m, steepest slope ${round(tr.steepestSlopeDeg)}°. Contours every ${tr.contours?.interval ?? '–'} m. North is up.`
    : 'Terrain map unavailable for this place.';
}

const stat = (label, value) => h('div', null, h('dt', null, label), h('dd', null, value));

function uvWord(uv) {
  if (uv == null) return '';
  if (uv >= 11) return '(extreme)';
  if (uv >= 8) return '(very high)';
  if (uv >= 6) return '(high)';
  if (uv >= 3) return '(moderate)';
  return '(low)';
}

function renderHazards() {
  const list = $('#hazard-list');
  list.replaceChildren(...state.hazards.map((hz) => {
    const level = hz.available ? hz.level : 'unknown';
    const details = h('details', { class: 'hazard', 'data-level': level, open: hz.available && (hz.level === 'warning' || hz.level === 'severe') },
      h('summary', null,
        h('span', { class: 'hz-bar', 'aria-hidden': 'true' }),
        h('span', { class: 'hz-name' }, hz.name),
        h('span', { class: 'hz-level' }, hz.available ? LEVEL_WORD[hz.level] : 'Not assessed'),
        h('span', { class: 'hz-metric' }, hz.metric),
        h('span', { class: 'hz-when' }, hz.date && hz.level !== 'clear' ? relDay(hz.date) : ''),
        icon('chevron', 'icon hz-chevron')),
      h('div', { class: 'hz-body' },
        h('div', null, h('h3', null, 'Why'), h('ul', null, hz.why.map((w) => h('li', null, w)))),
        hz.available ? h('div', null, h('h3', null, 'What to do'), h('ul', null, hz.actions.map((a) => h('li', null, a)))) : null));
    return h('li', null, details);
  }));
  $('#official').replaceChildren(
    'These levels are Overwatch estimates from open forecast models, using the thresholds shown in each item. They are not official warnings. Follow ',
    h('a', { href: OFFICIAL_SERVICE.url, target: '_blank', rel: 'noopener noreferrer' }, OFFICIAL_SERVICE.name),
    ' or your national weather service and local authorities.',
  );
}

function renderOutlook() {
  const { forecast, todayIndex: t } = state.data;
  const d = forecast.daily;
  // The last forecast day sometimes arrives empty; show only days with data.
  const days = [];
  for (let i = t; i < d.time.length; i++) if (d.temperature_2m_max[i] != null) days.push(i);
  const watchMm = THRESHOLDS.heavyRainMm[0];
  const scale = Math.max(watchMm * 1.4, ...days.map((i) => d.precipitation_sum[i] ?? 0));

  const chart = $('#outlook-days');
  chart.style.setProperty('--threshold', `${(watchMm / scale) * 100}%`);
  chart.replaceChildren(...days.map((i, k) => {
    const mm = d.precipitation_sum[i] ?? 0;
    const bar = h('span', { class: 'bar' });
    bar.style.setProperty('--h', `${Math.max((mm / scale) * 100, mm > 0 ? 2 : 0)}%`);
    return h('li', { class: `day${k >= THRESHOLDS.horizonDays ? ' later' : ''}${mm >= watchMm ? ' heavy' : ''}` },
      h('span', { class: 'dow' }, k === 0 ? 'Today' : weekdayFmt.format(asDate(d.time[i]))),
      h('span', { class: 'date' }, asDate(d.time[i]).getUTCDate()),
      icon(iconFor(d.weather_code[i], true), 'icon day-icon'),
      h('span', { class: 'tmax' }, `${round(d.temperature_2m_max[i])}°`),
      h('span', { class: 'tmin' }, `${round(d.temperature_2m_min[i])}°`),
      h('span', { class: 'rain' }, bar),
      h('span', { class: 'mm' }, `${round(mm, mm < 10 ? 1 : 0)}`),
      h('span', { class: 'pct' }, d.precipitation_probability_max[i] == null ? '' : `${d.precipitation_probability_max[i]}%`),
      h('span', { class: 'sr-only' }, `${describe(d.weather_code[i])}, ${round(mm, 1)} mm of rain`));
  }));
  $('#outlook-note').textContent = `Bars show rain in mm with the chance of rain below. The dashed line marks ${watchMm} mm, where a heavy-rain watch starts. Days after the first ${THRESHOLDS.horizonDays} are indicative only.`;
}

function renderLand() {
  const { forecast, todayIndex: t, terrain } = state.data;
  const L = state.land;
  const dry = dryRunAcross(forecast.daily.precipitation_sum, t);
  const sc = soilClass(L.soilMoisture);
  const slope = terrain?.steepestSlopeDeg;

  $('#land-readings').replaceChildren(
    stat('Elevation', `${round(forecast.elevation)} m`),
    stat('Steepest slope nearby', slope == null ? 'Unavailable' : `${round(slope)}°, ${slopeClass(slope)}`),
    stat('Rain, last 30 days', `${round(L.rain30)} mm`),
    stat('Water demand, last 30 days', `${round(L.et030)} mm`),
    stat('Water balance', `${L.balance30 >= 0 ? '+' : '−'}${round(Math.abs(L.balance30))} mm, ${L.balance30 >= 0 ? 'surplus' : 'deficit'}`),
    stat('Topsoil moisture', L.soilMoisture == null ? 'Unavailable' : `${round(L.soilMoisture, 2)} m³/m³, ${sc}`),
    stat('Dry days in a row', `${dry}`),
  );

  const tips = [];
  if (slope != null && slope >= 20) tips.push('Steep ground: terraces, grass strips along the contours and trees on the steepest parts hold soil in place.');
  else if (slope != null && slope >= 10) tips.push('Sloping ground: contour strips, mulch and cover crops slow runoff and keep the topsoil.');
  else tips.push('Gentle ground: cover crops and mulch protect bare soil from heavy rain.');
  if (L.balance30 < -50) tips.push('Water deficit: mulch, planting pits and roof-water tanks keep moisture for crops.');
  if (L.balance30 > 50 && slope >= 10) tips.push('Wet hillside: keep cut-off drains above fields clear so water does not run straight downhill.');
  const fire = state.hazards.find((x) => x.id === 'fire-weather');
  if (dry >= THRESHOLDS.dryDays[0] || (fire && fire.level !== 'clear')) tips.push('Dry vegetation: compost crop residue instead of burning it.');
  $('#land-tips').replaceChildren(...tips.map((tip) => h('li', null, tip)));
}

// ── Terrain map ─────────────────────────────────────────────────────────────

function drawTerrain() {
  const canvas = $('#terrain');
  const box = canvas.parentElement.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, box.width, box.height);

  const set = state.data?.terrain?.contours;
  if (!set) return;

  // The grid is square on the ground, so keep it square on screen.
  const wide = box.width > 760;
  const side = wide ? Math.min(box.height * 1.25, box.width * 0.62) : box.width * 1.05;
  const x0 = wide ? box.width - side : (box.width - side) / 2;
  const y0 = wide ? (box.height - side) / 2 : box.height - side * 0.85;
  const k = side / (set.m - 1);
  // Rows run south to north, so flip y: north is up.
  const X = (gx) => x0 + gx * k;
  const Y = (gy) => y0 + side - gy * k;

  const css = getComputedStyle(document.body);
  const level = document.body.dataset.level ?? 'clear';
  const line = css.getPropertyValue(level === 'clear' ? '--map-line' : `--lv-${level}`).trim() || '#3f6b35';

  ctx.lineCap = 'round';
  ctx.strokeStyle = line;
  for (const l of set.lines) {
    ctx.globalAlpha = l.index ? 0.75 : 0.42;
    ctx.lineWidth = l.index ? 1.7 : 0.9;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of l.segs) {
      ctx.moveTo(X(x1), Y(y1));
      ctx.lineTo(X(x2), Y(y2));
    }
    ctx.stroke();
  }

  // The place itself, at the centre of the grid.
  const cx = X((set.m - 1) / 2);
  const cy = Y((set.m - 1) / 2);
  ctx.globalAlpha = 1;
  ctx.fillStyle = css.getPropertyValue('--paper').trim() || '#fff';
  ctx.beginPath();
  ctx.arc(cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = css.getPropertyValue('--ink').trim() || '#1c3326';
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.beginPath();
  ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
  ctx.fill();
}

// ── Search and location ─────────────────────────────────────────────────────

let searchCtrl = null;

async function onSearch(ev) {
  ev.preventDefault();
  const q = $('#q').value.trim();
  if (q.length < 2) {
    setStatus('Type at least two letters of a place name.', true);
    return;
  }
  searchCtrl?.abort();
  searchCtrl = new AbortController();
  setStatus(`Searching for ${q}…`);
  try {
    const results = await searchPlaces(q, searchCtrl.signal);
    setStatus('');
    if (results.length === 0) {
      setStatus(`No place called "${q}" was found. Check the spelling or try a nearby town.`, true);
      closeResults();
    } else if (results.length === 1) {
      choose(results[0]);
    } else {
      openResults(results);
    }
  } catch (err) {
    if (err.name !== 'AbortError') setStatus(err.message, true);
  }
}

function openResults(results) {
  const list = $('#results');
  list.replaceChildren(...results.map((r) => h('li', null,
    h('button', { type: 'button', onclick: () => choose(r) }, h('strong', null, r.name), h('span', null, r.region)))));
  list.hidden = false;
  $('#q').setAttribute('aria-expanded', 'true');
  list.querySelector('button')?.focus();
}

function closeResults() {
  $('#results').hidden = true;
  $('#q').setAttribute('aria-expanded', 'false');
}

function choose(place) {
  closeResults();
  $('#q').value = '';
  showPlace(place);
}

function locate() {
  if (!navigator.geolocation) {
    setStatus('This browser cannot share its location. Search for a place instead.', true);
    return;
  }
  setStatus('Finding your location…');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      const label = await nameForCoords(lat, lon);
      showPlace({ ...label, lat, lon });
    },
    (err) => {
      setStatus(err.code === err.PERMISSION_DENIED
        ? 'Location is turned off for this site. Search for a place instead.'
        : 'Your location could not be found. Search for a place instead.', true);
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 },
  );
}

// ── Overwatch AI ────────────────────────────────────────────────────────────

const TOOL_WORDS = {
  weather: 'Checking the forecast',
  air_quality: 'Checking air quality',
  web_search: 'Searching the web',
  calculator: 'Working out the numbers',
  current_time: 'Checking the time',
};

const SUGGESTIONS = [
  "Explain this week's hazards for my area.",
  'What should farmers here do this week?',
  'Which trees and grasses would protect this land from erosion?',
];

function renderAsk() {
  const signedIn = Boolean(state.user);
  $('#ask-signed-out').hidden = signedIn;
  $('#ask-signed-in').hidden = !signedIn;
  if (signedIn) {
    $('#ask-user').textContent = state.user.displayName || state.user.email || 'your A1A ID';
  }
  const chips = $('#ask-suggestions');
  chips.hidden = !signedIn || state.chat.messages.length > 0;
  chips.replaceChildren(...SUGGESTIONS.map((s) => h('li', null, h('button', { type: 'button', class: 'chip', onclick: () => askQuestion(s) }, s))));
  const placeNote = $('#ask-place');
  placeNote.textContent = state.place ? `Answers use the readings for ${state.place.name}.` : '';
}

async function onSignIn() {
  const btn = $('#sign-in');
  btn.disabled = true;
  setAskNote('Finish signing in in the A1A ID window.');
  try {
    const user = await ai.signIn();
    state.user = user ?? (await ai.currentUser());
    setAskNote('');
    renderAsk();
    $('#ask-input').focus();
  } catch (err) {
    setAskNote(err.message, true);
  } finally {
    btn.disabled = false;
  }
}

function onSignOut() {
  ai.signOut();
  state.user = null;
  resetChat();
  renderAsk();
}

function setAskNote(text, isError = false) {
  const el = $('#ask-note');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('error', isError);
}

function resetChat(note) {
  state.chat.ctrl?.abort();
  state.chat = { placeKey: state.place ? placeKey(state.place) : null, messages: [], ctrl: null };
  $('#ask-log').replaceChildren(...(note ? [h('p', { class: 'log-note' }, note)] : []));
}

async function askQuestion(text) {
  const question = text.trim();
  if (!question || !state.data || state.chat.ctrl) return;
  if (!state.user) {
    setAskNote('Sign in with A1A ID to ask Overwatch AI.', true);
    return;
  }
  if (state.chat.placeKey !== placeKey(state.place)) {
    resetChat(state.chat.messages.length ? `New place: ${state.place.name}. Earlier answers were about somewhere else.` : null);
  }

  const first = state.chat.messages.length === 0;
  const content = first
    ? `${buildContext({ place: state.place, forecast: state.data.forecast, todayIndex: state.data.todayIndex, hazards: state.hazards, terrain: state.data.terrain, land: state.land })}\n\n${question}`
    : question;
  state.chat.messages.push({ role: 'user', content });
  $('#ask-suggestions').hidden = true;
  setAskNote('');

  const log = $('#ask-log');
  log.append(h('div', { class: 'msg user' }, h('p', null, question)));
  const body = h('div', { class: 'msg-body' }, h('p', { class: 'thinking' }, 'Thinking…'));
  const activity = h('p', { class: 'activity' });
  log.append(h('div', { class: 'msg bot' }, activity, body));
  log.setAttribute('aria-busy', 'true');
  scrollLog();

  const ctrl = new AbortController();
  state.chat.ctrl = ctrl;
  setAsking(true);
  let answer = '';
  let pending = false;
  const paint = () => {
    pending = false;
    body.innerHTML = renderMarkdown(answer); // escaped by construction, see markdown.js
    scrollLog();
  };

  try {
    await ai.ask({
      messages: state.chat.messages,
      signal: ctrl.signal,
      onText: (delta) => {
        answer += delta;
        activity.textContent = '';
        if (!pending) { pending = true; requestAnimationFrame(paint); }
      },
      onTool: (name) => { activity.textContent = `${TOOL_WORDS[name] ?? 'Working'}…`; },
    });
    paint();
    state.chat.messages.push({ role: 'assistant', content: answer || '(no answer)' });
  } catch (err) {
    activity.textContent = '';
    if (err.name === 'AbortError') {
      paint();
      body.append(h('p', { class: 'log-note' }, 'Stopped.'));
      if (answer) state.chat.messages.push({ role: 'assistant', content: answer });
      else state.chat.messages.pop();
    } else {
      state.chat.messages.pop(); // let the person ask again
      body.replaceChildren(h('p', { class: 'error' }, err.message));
      if (err.code === 'signed_out') { state.user = null; renderAsk(); }
      $('#ask-input').value = question;
    }
  } finally {
    state.chat.ctrl = null;
    setAsking(false);
    log.setAttribute('aria-busy', 'false');
  }
}

function setAsking(asking) {
  $('#ask-send').hidden = asking;
  $('#ask-stop').hidden = !asking;
  $('#ask-input').disabled = asking;
}

function scrollLog() {
  const log = $('#ask-log');
  log.scrollTop = log.scrollHeight;
}

function prefillQuestion(text) {
  const input = $('#ask-input');
  $('#ask').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  if (!state.user) {
    setAskNote('Sign in with A1A ID first, then ask.', false);
    $('#sign-in').focus();
    input.value = text;
    return;
  }
  input.value = text;
  input.focus();
}

// ── Start ───────────────────────────────────────────────────────────────────

const ambience = new Ambience($('#weather-canvas'), $('#sound'));

function wire() {
  $('#search').addEventListener('submit', onSearch);
  $('#locate').addEventListener('click', locate);
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('#search, #results')) closeResults();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !$('#results').hidden) { closeResults(); $('#q').focus(); }
  });

  $('#sign-in').addEventListener('click', onSignIn);
  $('#sign-out').addEventListener('click', onSignOut);
  $('#ask-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#ask-input');
    const text = input.value;
    input.value = '';
    askQuestion(text);
  });
  $('#ask-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); $('#ask-form').requestSubmit(); }
  });
  $('#ask-stop').addEventListener('click', () => state.chat.ctrl?.abort());
  $('#ask-land').addEventListener('click', () =>
    prefillQuestion('Which trees and grasses suit this land and would protect it from erosion? Keep it practical for a smallholder farmer.'));

  let resizeTimer;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(drawTerrain, 80);
  }).observe($('#hero'));
}

async function start() {
  wire();
  ai.takeTokenFromUrl();
  renderAsk();
  showPlace(initialPlace());
  try {
    state.user = await ai.currentUser();
  } catch (err) {
    // A1Ai unreachable: the hazard dashboard works without it.
    setAskNote(err.message, true);
  }
  renderAsk();
}

start();
