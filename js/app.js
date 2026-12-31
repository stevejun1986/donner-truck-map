// SPDX-License-Identifier: GPL-3.0-or-later
import {
  DIRECTIONS, LABEL, MAX_AGE, SUMMIT, groupPoints, isFresh, judgeDirection, judgeRow,
  milesFromSummit, parseAlerts, parseChain,
} from './status.js';

const D3 = 'https://cwwp2.dot.ca.gov/data/d3';
const TOWNS = { Summit: '39.32,-120.33', Truckee: '39.328,-120.183', Colfax: '39.1,-120.953', Sparks: '39.535,-119.753' };
const REFRESH = 2 * 60_000;

const state = { rows: [], report: null, cams: null, towns: {} };
const $ = (id) => document.getElementById(id);

/** Builds elements with text only, so feed text can never become markup. */
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k != null && k !== ''));
  return node;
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

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---------- status bar ----------

function drawStatus(now) {
  const open = new Set([...document.querySelectorAll('#status details[open]')].map((d) => d.id));
  const answers = DIRECTIONS.map((dir) => judgeDirection(state, dir, now));
  // Both answers first, so they fit on a phone screen together. The wording follows.
  const bar = answers.map((a) => el('div', { className: `answer ${a.state}` },
    el('h2', { textContent: `${a.direction}bound` }), el('strong', { textContent: LABEL[a.state] })));
  const details = answers.map((a) => {
    const dir = a.direction;
    const detail = el('article', { className: 'detail' }, el('h3', { textContent: `${dir}bound: ${LABEL[a.state]}` }));
    if (a.why) detail.append(el('p', { className: 'lead', textContent: `${a.why}.` }));

    const lead = a.report.lines.filter((l) => l.level === a.report.level && !['note', 'open'].includes(l.level));
    for (const l of lead) detail.append(el('p', { textContent: l.text }));
    if (a.report.lines.length && !lead.length) detail.append(el('p', { textContent: 'The road report lists no restriction for this truck.' }));
    detail.append(el('p', { className: 'time', textContent: `Caltrans road report: ${stamp(a.report.time)}` }));

    for (const l of a.chain.lines) {
      detail.append(el('p', {}, el('b', { textContent: `${l.places.slice(0, 3).join('; ')}${l.places.length > 3 ? ` and ${l.places.length - 3} more` : ''}: ` }), l.text));
    }
    detail.append(el('p', { className: 'time', textContent: `Chain control signs: ${stamp(a.chain.time)}` }));

    const rest = a.report.lines.filter((l) => !lead.includes(l));
    if (rest.length) {
      const id = `more-${dir}`;
      detail.append(el('details', { id, open: open.has(id) }, el('summary', { textContent: 'Rest of the Caltrans report' }),
        ...rest.map((l) => el('p', { textContent: l.text }))));
    }
    return detail;
  });
  $('status').replaceChildren(...bar, ...details);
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
  const out = [...found.values()].map((a) => el('div', { className: 'alert' },
    el('p', { className: 'lead', textContent: `${a.event}: ${[...a.towns].join(', ')}` }),
    el('p', { textContent: `${a.starts > now ? `Starts ${clock(a.starts)}. ` : ''}${Number.isFinite(a.ends) ? `Until ${clock(a.ends)} Pacific.` : 'No end time given.'}` })));
  if (missing.length) out.push(el('p', { className: 'lead', textContent: `Alerts unknown for ${missing.join(', ')}.` }));
  else if (!out.length) out.push(el('p', { textContent: 'No alerts for Summit, Truckee, Colfax or Sparks.' }));
  $('alerts').replaceChildren(...out);
}

// ---------- map ----------

let map, chainLayer, camLayer;
function makeMap() {
  if (!window.L) { $('map').textContent = 'The map didn’t load.'; return; }
  map = L.map('map', { scrollWheelZoom: false, zoomControl: false }).setView([SUMMIT.lat, SUMMIT.lon], 9);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 17, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  camLayer = L.layerGroup().addTo(map);
  chainLayer = L.layerGroup().addTo(map);
}
const pin = (cls, size) => L.divIcon({ className: `pin ${cls}`, iconSize: [size, size] });

const PIN_ORDER = ['note', 'open', 'chains', 'max', 'unknown', 'held', 'closed'];
let mapKey = '';
function drawChain(now) {
  if (!map) return;
  const points = groupPoints(state.rows, now);
  const key = JSON.stringify(points.map((p) => [p.name, p.level, p.signs.map((s) => [s.code, s.changed])]));
  if (key === mapKey) return; // leave an open popup alone when nothing changed
  mapKey = key;
  chainLayer.clearLayers();
  for (const p of points) {
    const title = `${p.name}, ${p.direction}bound`;
    L.marker([p.lat, p.lon], { icon: pin(p.level, 22), title, alt: `Chain control: ${title}`, zIndexOffset: 1000 * (1 + PIN_ORDER.indexOf(p.level)) }).bindPopup(() => el('div', {},
      el('b', { textContent: title }),
      ...p.signs.map((s) => el('p', {}, el('b', { textContent: judgeRow(s, Date.now()) === 'unknown' ? `Unknown (last read ${s.code || 'nothing'}). ` : `${s.code}. ` }), s.text,
        el('br'), el('span', { className: 'time', textContent: Number.isFinite(s.changed) ? `Set ${clock(s.changed)} Pacific` : 'Set time unknown' }))),
      el('p', { className: 'time', textContent: `Feed: ${stamp(p.time)}` }))).addTo(chainLayer);
  }
}

// ---------- cameras ----------

function parseCams(json) {
  if (!Array.isArray(json?.data)) throw new Error('unexpected format');
  return json.data.map((x) => x.cctv).filter((c) => c?.location?.route === 'I-80').map((c) => ({
    name: String(c.location.locationName), lat: parseFloat(c.location.latitude), lon: parseFloat(c.location.longitude),
    inService: String(c.inService).toLowerCase() === 'true', url: String(c.imageData?.static?.currentImageURL ?? ''),
  })).filter((c) => milesFromSummit(c.lat, c.lon) <= 65 && c.url.startsWith(`${D3}/cctv/image/`)).sort((a, b) => a.lon - b.lon);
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
    ...Object.keys(TOWNS).map((t) => [`Weather alerts, ${t}`, Date.parse(state.towns[t]?.updated ?? ''), MAX_AGE.alerts]),
  ];
  $('ages').replaceChildren(...feeds.map(([name, t, max]) => el('li', {
    textContent: `${name}: ${Number.isFinite(t) ? stamp(t) : 'missing'}${isFresh(t, max, now) ? '' : ' (not used)'}`,
  })), el('li', { textContent: 'Cameras: each picture shows its own time' }));
}

// Runs often, with or without a signal, so an answer goes unknown on time.
function draw() {
  const now = Date.now();
  drawStatus(now); drawAlerts(now); drawChain(now); drawAges(now);
  document.querySelectorAll('.shot').forEach((b) => b.age?.());
}

let busy = false;
async function refresh() {
  if (busy) return;
  busy = true;
  // A failed fetch keeps the last copy, which still ages out by its own timestamp.
  const load = (p, use) => p.then(use).then(draw).catch((e) => console.warn(e));
  await Promise.all([
    load(getJson(`${D3}/cc/ccStatusD03.json`), (j) => { state.rows = parseChain(j); }),
    load(getJson(`data/road-report.json?t=${Math.floor(Date.now() / 60_000)}`), (j) => { state.report = j; }),
    ...Object.entries(TOWNS).map(([t, p]) => load(getJson(`https://api.weather.gov/alerts/active?point=${p}`), (j) => { state.towns[t] = j; })),
    state.cams ? null : getJson(`${D3}/cctv/cctvStatusD03.json`).then((j) => { state.cams = parseCams(j); drawCams(); })
      .catch(() => $('cameras').replaceChildren(el('p', { textContent: 'Camera list not available. Trying again shortly.' }))),
  ]);
  busy = false;
}

makeMap();
draw();
refresh();
setInterval(draw, 30_000);
setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { draw(); refresh(); } });
