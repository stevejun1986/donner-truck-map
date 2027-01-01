// SPDX-License-Identifier: GPL-3.0-or-later
import { WORKER } from './config.js';
import {
  D3, DIRECTIONS, LABEL, MAX_AGE, SUMMIT, groupPoints, isFresh, judgeDirection, judgeRow, newest,
  parseAlerts, parseCams, parseChain, parseClosures, parseReport, parseSigns, signsAlong, sortClosures,
} from './status.js';

const TOWNS = { Summit: '39.32,-120.33', Truckee: '39.328,-120.183', Colfax: '39.1,-120.953', Sparks: '39.535,-119.753' };
const REFRESH = 4 * 60_000;
const CLOSURES_EVERY = 10 * 60_000; // a long list that changes slowly
const MIN_GAP = 60_000; // coming back to the tab sooner than this doesn't fetch again

const state = { rows: [], signs: [], closures: null, report: null, cams: null, towns: {} };
const $ = (id) => document.getElementById(id);

/** Builds elements with text only, so feed text can never become markup. */
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k != null && k !== ''));
  return node;
}
/** Changes only what differs, so selected text and keyboard focus survive a redraw. */
function patch(parent, kids) {
  const old = [...parent.childNodes];
  if (old.length !== kids.length) { parent.replaceChildren(...kids); return; }
  kids.forEach((kid, i) => {
    const was = old[i];
    if (was.isEqualNode(kid)) return;
    if (was.nodeType === Node.ELEMENT_NODE && was.cloneNode(false).isEqualNode(kid.cloneNode(false))) patch(was, [...kid.childNodes]);
    else was.replaceWith(kid);
  });
}
const clock = (ms) => new Date(ms).toLocaleString('en-US', {
  timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
function age(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return 'time unknown';
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  return min < 60 ? `${min} min old` : min < 2880 ? `${Math.round(min / 60)} hr old` : `${Math.round(min / 1440)} days old`;
}
const stamp = (ms) => (Number.isFinite(ms) ? `${clock(ms)} Pacific, ${age(ms)}` : 'time unknown');

async function get(url) {
  // no-cache still asks the server every time, but an unchanged feed isn't sent again.
  const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}
const getJson = async (url) => (await get(url)).json();
const getText = async (url) => (await get(url)).text();

/** What a jump button says under its name. Unknown is said in words, never as 0. */
const count = (id, text) => { const n = $(`n-${id}`); if (n.textContent !== String(text)) n.textContent = text; };

// ---------- status bar ----------

function drawStatus(now) {
  const open = new Set([...document.querySelectorAll('#details details[open]')].map((d) => d.id));
  const answers = DIRECTIONS.map((dir) => judgeDirection(state, dir, now));
  // Both answers first, so they fit on a phone screen together. The wording follows.
  const bar = answers.map((a) => el('div', { className: `answer ${a.state}` },
    el('h2', { textContent: `${a.direction}bound` }), el('strong', { textContent: LABEL[a.state] }),
    a.flag ? el('span', { textContent: a.flag }) : null));
  const details = answers.map((a) => {
    const dir = a.direction;
    const detail = el('article', { className: 'detail' }, el('h3', { textContent: `${dir}bound: ${LABEL[a.state]}` }));
    if (a.why) detail.append(el('p', { className: 'lead', textContent: `${a.why}.` }));
    for (const l of a.chain.lines) {
      detail.append(el('p', {}, el('b', { textContent: `${l.places.slice(0, 3).join('; ')}${l.places.length > 3 ? ` and ${l.places.length - 3} more` : ''}: ` }), l.text));
    }
    detail.append(el('p', { className: 'time', textContent: `Chain control signs: ${stamp(a.chain.time)}` }));

    const warn = {
      'Road report: no trucks': 'Caltrans’ road report says trucks can’t go. The box follows the chain control signs. Call 800-427-7623 before you roll.',
      'Road report disagrees': 'Caltrans’ road report doesn’t list this. The box follows the chain control signs. Call 800-427-7623 to confirm.',
      'Road report unknown': `${a.report.why}. The box follows the chain control signs only.`,
    }[a.flag];
    if (warn) detail.append(el('p', { className: 'lead', textContent: warn }));
    const lead = a.report.lines.filter((l) => l.level === a.report.level && !['note', 'open'].includes(l.level));
    for (const l of lead) detail.append(el('p', { textContent: l.text }));
    if (a.report.lines.length && !lead.length) detail.append(el('p', { textContent: 'The road report lists no restriction for this truck.' }));
    detail.append(el('p', { className: 'time', textContent: `Caltrans road report: ${stamp(a.report.time)}` }));

    const rest = a.report.lines.filter((l) => !lead.includes(l));
    if (rest.length) {
      const id = `more-${dir}`;
      detail.append(el('details', { id, open: open.has(id) }, el('summary', { textContent: 'Rest of the Caltrans report' }),
        ...rest.map((l) => el('p', { textContent: l.text }))));
    }
    return detail;
  });
  // Color never stands alone: every box says its answer in words, and this says what the colors mean.
  const key = el('p', { className: 'key' }, ...[['open', 'No chains'], ['max', 'Chains, up to max'], ['closed', 'Closed or trucks held'], ['unknown', 'Unknown']]
    .flatMap(([c, text]) => [el('span', { className: `dot ${c}` }), `${text} `]));
  patch($('status'), bar);
  patch($('details'), [key, ...details]);
}

// ---------- message signs ----------

const setAt = (ms) => el('span', { className: 'time', textContent: Number.isFinite(ms) ? `Set ${clock(ms)} Pacific` : 'Set time unknown' });
const oldest = (list) => (list.length && list.every((x) => Number.isFinite(x.time)) ? Math.min(...list.map((x) => x.time)) : null);

function drawSigns(now) {
  if (!state.signs.length || !isFresh(oldest(state.signs), MAX_AGE.signs, now)) {
    count('signs', 'unknown');
    patch($('signs'), [el('p', { className: 'lead', textContent: 'Message signs unknown. The feed is missing or out of date.' })]);
    return;
  }
  const lit = DIRECTIONS.flatMap((dir) => signsAlong(state.signs, dir)).filter((s) => s.inService && s.pages.length);
  count('signs', `${lit.length} on`);
  patch($('signs'), DIRECTIONS.map((dir) => {
    const mine = signsAlong(state.signs, dir);
    const names = (list) => list.map((s) => s.name).join('; ');
    const blank = mine.filter((s) => s.inService && !s.pages.length), off = mine.filter((s) => !s.inService);
    return el('div', {}, el('h3', { textContent: `${dir}bound` }),
      ...mine.filter((s) => s.inService && s.pages.length).map((s) => el('div', { className: 'message' },
        el('b', { textContent: s.name }), ...s.pages.map((t) => el('p', { className: 'board', textContent: t })), setAt(s.changed))),
      blank.length ? el('p', { className: 'time', textContent: `Blank: ${names(blank)}` }) : null,
      off.length ? el('p', { className: 'time', textContent: `Out of service: ${names(off)}` }) : null);
  }));
}

// ---------- lane closures ----------

function closureItem(c, now) {
  const what = c.full ? `${c.facility} closed` : `${c.facility}, closed: ${c.lanes.replace(/^(?=\d)/, 'lane ').replace('RShoulder', 'right shoulder').replace('LShoulder', 'left shoulder') || 'lanes not given'}${c.total ? ` (of ${c.total} lanes)` : ''}`;
  const span = ({ start, end }) => (c.active ? (end ? `Until ${clock(end)} Pacific` : 'No end time given')
    : `${clock(start)} to ${end ? `${clock(end)} Pacific` : 'no end time given'}${start < now ? ' (not reported started)' : ''}`);
  return el('div', { className: 'closure' },
    el('b', { textContent: `${c.direction}bound, ${c.where}${c.near && !c.where.includes(c.near) ? ` (${c.near})` : ''}` }),
    el('p', { textContent: `${what}. ${c.work}` }),
    ...c.times.map((t) => el('p', { className: 'time', textContent: span(t) })));
}
function drawClosures(now) {
  const r = sortClosures(state.closures, now);
  if (!r.ok) {
    count('closures', 'unknown');
    patch($('closures'), [el('p', { className: 'lead', textContent: 'Lane closures unknown. The list is missing or out of date.' })]);
    return;
  }
  count('closures', `${r.active.length} now${r.planned.length ? `, ${r.planned.length}\u00a0planned` : ''}`);
  const open = Boolean(document.querySelector('#planned[open]'));
  const out = r.active.length ? r.active.map((c) => closureItem(c, now)) : [el('p', { textContent: 'No lane or ramp closures reported under way.' })];
  if (r.planned.length) out.push(el('details', { id: 'planned', open }, el('summary', { textContent: `Planned in the next 7 days (${r.planned.length})` }), ...r.planned.map((c) => closureItem(c, now))));
  patch($('closures'), out);
}

// ---------- alerts ----------

function drawAlerts(now) {
  const found = new Map(), missing = [];
  for (const town of Object.keys(TOWNS)) {
    const r = parseAlerts(state.towns[town], now);
    if (!r.ok) missing.push(town);
    for (const a of r.alerts) {
      // Offices split one storm into several alerts. Show each kind and end time once.
      const key = `${a.event}|${a.ends}`;
      const seen = found.get(key) ?? { ...a, towns: new Set() };
      if (a.starts < seen.starts) seen.starts = a.starts;
      found.set(key, seen);
      seen.towns.add(town);
    }
  }
  count('alerts', !missing.length ? found.size : found.size ? `${found.size}, some unknown` : 'unknown');
  const out = [...found.values()].map((a) => el('div', { className: 'alert' },
    el('p', { className: 'lead', textContent: `${a.event}: ${[...a.towns].join(', ')}` }),
    el('p', { textContent: `${a.starts > now ? `Starts ${clock(a.starts)}. ` : ''}${Number.isFinite(a.ends) ? `Until ${clock(a.ends)} Pacific.` : 'No end time given.'}` })));
  if (missing.length) out.push(el('p', { className: 'lead', textContent: `Alerts unknown for ${missing.join(', ')}.` }));
  else if (!out.length) out.push(el('p', { textContent: 'No alerts for Summit, Truckee, Colfax or Sparks.' }));
  patch($('alerts'), out);
}

// ---------- map ----------

let map, camLayer, signPins, chainPins;
function makeMap() {
  if (!window.L) { $('map').textContent = 'The map didn’t load.'; return; }
  map = L.map('map', { scrollWheelZoom: false, zoomControl: false }).setView([SUMMIT.lat, SUMMIT.lon], 9);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 17, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  camLayer = L.layerGroup().addTo(map);
  signPins = pinLayer(signMarker, fillSign);
  chainPins = pinLayer(chainMarker, fillChain);
}
const pin = (cls, size) => L.divIcon({ className: `pin ${cls}`, iconSize: [size, size] });

/**
 * A set of pins that stays put while nothing about the pins changes. Bubbles are filled
 * from the newest reading, so one never shows an older reading than its pin.
 */
function pinLayer(makeMarker, fill) {
  const layer = L.layerGroup().addTo(map), bubbles = new Map();
  let latest = new Map(), shown = '';
  const show = (id) => { const { box } = bubbles.get(id); patch(box, fill(latest.get(id))); return box; };
  return (points, key) => {
    latest = new Map(points.map((p) => [p.id, p]));
    if (key === shown) {
      for (const [id, { marker }] of bubbles) if (marker.isPopupOpen()) show(id);
      return;
    }
    shown = key;
    layer.clearLayers();
    bubbles.clear();
    for (const p of points) {
      const marker = makeMarker(p);
      bubbles.set(p.id, { marker, box: el('div') });
      marker.bindPopup(() => show(p.id)).addTo(layer);
    }
  };
}

const PIN_ORDER = ['note', 'open', 'chains', 'max', 'unknown', 'held', 'closed'];
function chainMarker(p) {
  const title = `${p.name}, ${p.direction}bound`;
  return L.marker([p.lat, p.lon], { icon: pin(p.level, 22), title, alt: `Chain control: ${title}`, zIndexOffset: 1000 * (2 + PIN_ORDER.indexOf(p.level)) });
}
const fillChain = (p) => [
  el('b', { textContent: `${p.name}, ${p.direction}bound` }),
  ...p.signs.map((s) => el('p', {}, el('b', { textContent: judgeRow(s, Date.now()) === 'unknown' ? `Unknown (last read ${s.code || 'nothing'}). ` : `${s.code}. ` }), s.text,
    el('br'), setAt(s.changed))),
  el('p', { className: 'time', textContent: `Feed: ${stamp(p.time)}` }),
];

function signMarker(s) {
  const title = `Message sign: ${s.name}, ${s.direction}bound`;
  return L.marker([s.lat, s.lon], { icon: pin(s.inService && s.pages.length ? 'sign' : 'sign blank', 18), title, alt: title, zIndexOffset: 1000 });
}
function fillSign(s) {
  const fresh = isFresh(s.time, MAX_AGE.signs, Date.now());
  const says = !fresh ? ['Unknown. The sign feed is out of date.'] : !s.inService ? ['Out of service.'] : s.pages.length ? s.pages : ['Blank.'];
  return [
    el('b', { textContent: `${s.name}, ${s.direction}bound` }),
    ...says.map((t) => el('p', { className: fresh && s.inService && s.pages.length ? 'board' : '', textContent: t })),
    el('p', {}, setAt(s.changed)),
    el('p', { className: 'time', textContent: `Feed: ${stamp(s.time)}` }),
  ];
}

function drawPins(now) {
  if (!map) return;
  const points = groupPoints(state.rows, now);
  chainPins(points, JSON.stringify(points.map((p) => [p.id, p.name, p.level])));
  signPins(state.signs, JSON.stringify(state.signs.map((s) => [s.id, s.name, s.inService && s.pages.length > 0])));
}

// ---------- cameras ----------

/** The saved list is a few KB; Caltrans' own is about 850 KB, so that is only the fallback. */
async function loadCams() {
  try {
    const saved = await getJson('data/cameras.json');
    if (saved.cams?.length && isFresh(saved.savedAt, MAX_AGE.cameraList, Date.now())) return saved.cams;
  } catch { /* no saved list */ }
  return parseCams(await getJson(`${D3}/cctv/cctvStatusD03.json`));
}

/** Loads a still only when asked. The time is the picture file's own Last-Modified. */
async function shoot(cam, box, done = () => {}) {
  box.replaceChildren(el('p', { textContent: 'Loading picture…' }));
  try {
    const res = await fetch(cam.url, { cache: 'no-store', signal: AbortSignal.timeout(25_000) });
    if (!res.ok) throw new Error();
    const time = Date.parse(res.headers.get('Last-Modified') ?? '');
    const src = URL.createObjectURL(await res.blob());
    const img = el('img', { alt: `Camera: ${cam.name}` });
    img.onload = () => { URL.revokeObjectURL(src); done(); };
    img.onerror = () => { URL.revokeObjectURL(src); box.replaceChildren(el('p', { textContent: 'Picture not available.' })); };
    img.src = src;
    const caption = el('p', { className: 'time' });
    box.replaceChildren(img, caption);
    box.age = () => {
      const old = !cam.inService || !isFresh(time, MAX_AGE.camera, Date.now());
      box.classList.toggle('old', old);
      caption.replaceChildren(old ? el('span', { className: 'old-tag', textContent: cam.inService ? 'Old picture. ' : 'Camera out of service. ' }) : '', stamp(time));
    };
    box.age();
  } catch {
    box.replaceChildren(el('p', { textContent: 'Picture not available.' }));
  }
}

function drawCams() {
  if (!state.cams.length) { $('cameras').replaceChildren(el('p', { textContent: 'No cameras listed right now.' })); return; }
  $('cameras').replaceChildren(...state.cams.map((cam) => {
    const box = el('div', { className: 'shot' });
    const btn = el('button', { className: 'cam-btn', type: 'button', textContent: cam.name, onclick: () => shoot(cam, box) });
    return el('div', {}, btn, box);
  }));
  if (!map) return;
  camLayer.clearLayers();
  for (const cam of state.cams) {
    const box = el('div', { className: 'shot' });
    const popup = L.popup({ minWidth: 260, maxWidth: 320 }).setContent(el('div', {}, el('b', { textContent: cam.name }), box));
    L.marker([cam.lat, cam.lon], { icon: pin('cam', 16), title: `Camera: ${cam.name}`, alt: `Camera: ${cam.name}` })
      .bindPopup(popup).on('popupopen', () => shoot(cam, box, () => popup.update())).addTo(camLayer);
  }
}

// ---------- refresh ----------

function drawAges(now) {
  const chain = state.rows.map((r) => r.time);
  const feeds = [
    ['Chain control', chain.length && chain.every(Number.isFinite) ? Math.min(...chain) : null, MAX_AGE.chain],
    ['Road report', state.report?.asOf, MAX_AGE.report],
    ['Message signs', oldest(state.signs), MAX_AGE.signs],
    ['Lane closures', state.closures?.asOf, MAX_AGE.closures],
    ...Object.keys(TOWNS).map((t) => [`Weather alerts, ${t}`, Date.parse(state.towns[t]?.updated ?? ''), MAX_AGE.alerts]),
  ];
  patch($('ages'), [...feeds.map(([name, t, max]) => el('li', {
    textContent: `${name}: ${Number.isFinite(t) ? stamp(t) : 'missing'}${isFresh(t, max, now) ? '' : ' (not used)'}`,
  })), el('li', { textContent: 'Cameras: each picture shows its own time' })]);
}

// Runs often, with or without a signal, so an answer goes unknown on time.
function draw() {
  const now = Date.now();
  count('cameras', state.cams ? state.cams.length : 'unknown');
  drawStatus(now); drawSigns(now); drawClosures(now); drawAlerts(now); drawPins(now); drawAges(now);
  document.querySelectorAll('.shot').forEach((b) => b.age?.());
}

/** Live through the Worker, and the scheduled job's saved copy as a spare. Whichever Caltrans stamped last is used. */
async function loadSaved(file, path, parse, have) {
  const saved = getJson(`data/${file}.json?t=${Math.floor(Date.now() / 60_000)}`);
  const live = WORKER ? getText(WORKER + path).then(parse) : Promise.reject(new Error('no Worker set'));
  const got = await Promise.allSettled([live, saved]);
  if (WORKER && got[0].status === 'rejected') console.warn(path, got[0].reason);
  const best = newest([have, ...got.map((r) => r.value)]);
  if (!best) throw new Error(`${file}: no copy available`);
  return best;
}

let busy = false, lastGood = -Infinity;
async function refresh() {
  if (busy || Date.now() - lastGood < MIN_GAP) return;
  busy = true;
  const started = Date.now();
  let failed = false; // after any failure, the next try doesn't have to wait
  // A failed fetch keeps the last copy, which still ages out by its own timestamp.
  const load = (p, use) => p.then(use).then(draw).catch((e) => { failed = true; console.warn(e); });
  await Promise.all([
    load(getJson(`${D3}/cc/ccStatusD03.json`), (j) => { state.rows = parseChain(j); }),
    load(getText(`${D3}/cms/cmsStatusD03.csv`), (t) => { state.signs = parseSigns(t); }),
    load(loadSaved('road-report', '/road-report', parseReport, state.report), (j) => { state.report = j; }),
    isFresh(state.closures?.asOf, CLOSURES_EVERY, Date.now()) ? null
      : load(loadSaved('closures', '/closures', (t) => parseClosures(JSON.parse(t)), state.closures), (j) => { state.closures = j; }),
    ...Object.entries(TOWNS).map(([t, p]) => load(getJson(`https://api.weather.gov/alerts/active?point=${p}`), (j) => { state.towns[t] = j; })),
    state.cams ? null : loadCams().then((cams) => { state.cams = cams; drawCams(); draw(); })
      .catch(() => { failed = true; $('cameras').replaceChildren(el('p', { textContent: 'Camera list not available. Trying again shortly.' })); }),
  ]);
  if (!failed) lastGood = started;
  busy = false;
}

// ---------- new versions ----------

// Everything that makes up this page. A test checks that no file in js/ is missing here.
const FILES = [location.href.split('#')[0], 'style.css', 'js/app.js', 'js/config.js', 'js/status.js', 'js/theme.js'];
const CHECK_EVERY = 5 * 60_000;
const IDLE = 60_000; // never reload under someone's thumb
const readPage = async (cache) => JSON.stringify(await Promise.all(FILES.map(async (f) => {
  const res = await fetch(f, { cache, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
})));

/** Screens stay open for days, so reload when a new version is published. With no signal, nothing happens. */
let touched = -Infinity, checked = Date.now();
const running = readPage('force-cache').catch(() => null); // the copies this page was just loaded from
async function checkVersion() {
  if (document.hidden || Date.now() - checked < CHECK_EVERY) return;
  checked = Date.now();
  try {
    // no-cache also puts the new files in the browser's cache, so the reload can't pick up old ones.
    const [was, latest] = [await running, await readPage('no-cache')];
    if (was && was !== latest && Date.now() - touched > IDLE) location.reload();
  } catch (e) { console.warn('version check', e); }
}
for (const type of ['pointerdown', 'keydown', 'scroll']) addEventListener(type, () => { touched = Date.now(); }, { passive: true, capture: true });

makeMap();
draw();
refresh();
setInterval(checkVersion, 30_000);
setInterval(draw, 30_000);
setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { draw(); refresh(); checkVersion(); } });
