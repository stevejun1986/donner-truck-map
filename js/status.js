// SPDX-License-Identifier: GPL-3.0-or-later
// All the judging happens here, with no page or network code, so it can be tested.
// The vehicle is always a normal five-axle: tandem-drive tractor, one semitrailer.

const MIN = 60_000;
export const MAX_AGE = {
  chain: 15 * MIN,
  report: 30 * MIN,
  signs: 15 * MIN,
  closures: 30 * MIN,
  alerts: 15 * MIN,
  camera: 15 * MIN,
  cameraList: 24 * 60 * MIN, // names and places only; each picture has its own time
};
const FUTURE_SLACK = 5 * MIN;
const MIN_ROWS = 8; // fewer I-80 signs than this per direction means the feed is broken

export const DIRECTIONS = ['West', 'East'];
export const LABEL = {
  open: 'No chains', chains: 'Chains required', max: 'Max chains', held: 'Trucks held', closed: 'Closed', unknown: 'Unknown',
};
// "chains" = chains are required but the level for trucks is not stated.
const RANK = { note: 0, open: 1, chains: 2, max: 3, unknown: 4, held: 5, closed: 6 };
const worst = (list) => list.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'note');

export const SUMMIT = { lat: 39.32, lon: -120.33 };
export function milesFromSummit(lat, lon) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat - SUMMIT.lat) * r) / 2) ** 2
    + Math.cos(lat * r) * Math.cos(SUMMIT.lat * r) * Math.sin(((lon - SUMMIT.lon) * r) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(a));
}

// ---------- time ----------

const pacific = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});
function pacificOffset(ms) {
  const p = Object.fromEntries(pacific.formatToParts(ms).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}
/** Caltrans gives Pacific clock time with no offset. Returns epoch ms, or null. */
export function pacificTime(date, time) {
  const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date ?? '');
  const t = /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(time ?? '');
  if (!d || !t) return null;
  const wall = Date.UTC(+d[1], d[2] - 1, +d[3], +t[1], +t[2], +(t[3] ?? 0));
  // In the repeated hour each November, both answers fit. Take the earlier one,
  // so the data looks older rather than fresher.
  const fits = [7, 8].map((h) => wall + h * 3600_000).filter((ms) => pacificOffset(ms) === wall - ms);
  return fits.length ? Math.min(...fits) : null;
}

/** Missing, unreadable, too old or future-dated all count as not fresh. */
export function isFresh(time, maxAge, now) {
  return Number.isFinite(time) && now - time <= maxAge && time - now <= FUTURE_SLACK;
}

// ---------- chain control feed ----------

const CODES = {
  'R-0': 'open', W: 'open',
  'R-1': 'chains', 'R-1 MODIFIED': 'chains', 'R-2': 'chains', 'R-3': 'chains', MIN: 'chains',
  MAX: 'max', TS: 'max',
  TTS: 'note', TTSD: 'note', // single drive axle only: does not apply to this truck
  HT: 'held', TH: 'held', TTA: 'held',
  RC: 'closed', 'ROAD CLOSED': 'closed',
};
export const judgeCode = (code) => {
  const key = String(code ?? '').trim().toUpperCase();
  return Object.hasOwn(CODES, key) ? CODES[key] : 'unknown';
};

/** I-80 chain signs in range, one row per sign. */
export function parseChain(json) {
  if (!Array.isArray(json?.data)) return [];
  const rows = [];
  for (const { cc } of json.data) {
    const l = cc?.location;
    if (l?.route !== 'I-80') continue;
    const lat = parseFloat(l.latitude), lon = parseFloat(l.longitude);
    if (!(milesFromSummit(lat, lon) <= 65)) continue;
    const s = cc.statusData ?? {};
    rows.push({
      lat, lon, name: l.locationName, direction: l.direction,
      code: String(s.status ?? ''), text: String(s.statusDescription ?? ''),
      inService: String(cc.inService).toLowerCase() === 'true',
      time: pacificTime(cc.recordTimestamp?.recordDate, cc.recordTimestamp?.recordTime),
      changed: pacificTime(s.statusTimestamp?.statusDate, s.statusTimestamp?.statusTime),
    });
  }
  return rows;
}
export function judgeRow(row, now) {
  if (!row.inService || !isFresh(row.time, MAX_AGE.chain, now)) return 'unknown';
  const level = judgeCode(row.code);
  // The code and the wording should agree. If the wording says closed and the code doesn't, trust neither.
  return /closed to traffic/i.test(row.text) && level !== 'closed' ? 'unknown' : level;
}

/** One marker per place and direction; several signs can stand at one place. */
export function groupPoints(rows, now) {
  const points = new Map();
  for (const row of rows) {
    const key = [row.lat, row.lon, row.direction].join();
    if (!points.has(key)) points.set(key, { ...row, id: key, signs: [] });
    points.get(key).signs.push(row);
  }
  return [...points.values()].map((p) => ({ ...p, level: worst(p.signs.map((s) => judgeRow(s, now))) }));
}

function judgeChain(rows, direction, now) {
  const mine = rows.filter((r) => r.direction === direction);
  const times = mine.map((r) => r.time);
  const time = mine.length && times.every(Number.isFinite) ? Math.min(...times) : null;
  if (mine.length < MIN_ROWS) return { level: 'unknown', time, why: 'Chain control feed is missing', lines: [] };
  const judged = mine.map((r) => ({ ...r, level: judgeRow(r, now) }));
  const level = worst(judged.map((r) => r.level));
  // Say each wording once, listing where it applies. Only what drives the answer.
  const by = new Map();
  for (const r of judged) {
    if (r.level !== level || level === 'open' || level === 'note') continue;
    const text = r.text || r.code || 'No wording given';
    if (!by.has(text)) by.set(text, new Set());
    by.get(text).add(r.name);
  }
  const lines = [...by].map(([text, places]) => ({ text, places: [...places] }));
  const why = level !== 'unknown' ? null
    : !isFresh(time, MAX_AGE.chain, now) ? 'Chain control feed is out of date'
      : 'A chain control sign can’t be read';
  return { level: level === 'note' ? 'open' : level, time, why, lines: isFresh(time, MAX_AGE.chain, now) ? lines : [] };
}

// ---------- road report text ----------

const decode = (s) => s.replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Pulls the Sierra part of I-80 out of Caltrans' road report page. */
export function parseReport(html) {
  const text = decode(String(html ?? ''));
  const m = /latest reported as of \w+, (\w+) (\d{1,2})\w*, (\d{4}) at (\d{1,2}):(\d\d) ([AP])M/i.exec(text);
  let asOf = null;
  if (m) {
    const month = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    const hour = (+m[4] % 12) + (m[6].toUpperCase() === 'P' ? 12 : 0);
    const two = (n) => String(n).padStart(2, '0');
    if (month) asOf = pacificTime(`${m[3]}-${two(month)}-${two(m[2])}`, `${two(hour)}:${m[5]}`);
  }
  const section = /<h3>\s*I[ -]?80\s*<\/h3>([\s\S]*?)(?:<h3|<hr|$)/i.exec(String(html ?? ''))?.[1] ?? '';
  const paragraphs = [];
  let region = '';
  for (const [, body] of section.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    const head = /<strong>\s*\[([\s\S]*?)\]\s*<\/strong>/i.exec(body);
    if (head) region = decode(head[1]);
    const line = decode(head ? body.replace(head[0], ' ') : body);
    if (line && /sierra nevada/i.test(region)) paragraphs.push(line);
  }
  return { asOf, paragraphs };
}

// I-80 places, west to east.
const ALONG = ['sacramento', 'roseville', 'rocklin', 'loomis', 'newcastle', 'auburn', 'applegate', 'colfax', 'gold run', 'dutch flat', 'alta',
  'baxter', 'drum', 'whitmore', 'blue canyon', 'nyack', 'emigrant gap', 'yuba gap', 'cisco', 'rainbow', 'kingvale', 'soda springs', 'norden',
  'castle peak', 'donner summit', 'donner lake', 'truckee', 'boca', 'floriston', 'nevada state line', 'verdi', 'mogul', 'reno', 'sparks', 'fernley'];
const placeIn = (text) => ALONG.findIndex((p) => new RegExp(`\\b${p}\\b`).test(text));

/** Caltrans writes "from A to B" in the direction of travel. Returns null when that can't be told. */
function travelOrder(text) {
  const m = /\bfrom (.+?) to (.+?)(?= - |$)/.exec(text.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' '));
  const a = m ? placeIn(m[1]) : -1, b = m ? placeIn(m[2]) : -1;
  return a < 0 || b < 0 || a === b ? null : a < b ? 'East' : 'West';
}

export function directionsOf(text) {
  const west = /\bwest ?bound\b|\bwb\b/i.test(text), east = /\beast ?bound\b|\beb\b/i.test(text);
  if (west !== east) return [west ? 'West' : 'East'];
  if (west || /both directions/i.test(text)) return DIRECTIONS;
  // A full closure with no direction counts both ways, whatever the order: on Dec 31, 2026
  // "closed from Colfax to the Nevada State line" shut both. So does wording that can't be sorted.
  if (['closed', 'unknown'].includes(judgeParagraph(text))) return DIRECTIONS;
  const way = travelOrder(text);
  return way ? [way] : DIRECTIONS;
}

// Single drive axle tractors pulling doubles. Has to match tightly: anything looser
// falls through and is judged as a closure or as unknown.
const DOUBLES_RIG = '(?:all )?single[- ](?:drive[- ]axle|axle[- ]drive)(?: (?:tractors?|trucks?|tractor[- ](?:semi[- ]?)?trailers?)(?: combinations?)?)? (?:pulling|towing|with) (?:a )?(?:set of )?(?:doubles?(?: trailers?)?|(?:two|2) trailers)\\b';
const DOUBLES_ONLY = new RegExp(
  `(?:is |are )?(?:closed|prohibited) (?:(?:east|west)bound )?(?:to|for) ${DOUBLES_RIG}`
  + `|(?:(?:east|west)bound )?${DOUBLES_RIG} are (?:currently )?being (?:held|stopped|turned (?:around|back))`, 'g');
const PLACES = /placer|nevada|sierra co|washoe|applegate|colfax|gold run|alta|baxter|nyack|yuba gap|cisco|kingvale|soda springs|donner|truckee|boca|floriston|mogul|reno/;
const TRUCKS = '(?:trucks?|big rigs?|tractor|semi|commercial vehicles?|high[- ]profile|vehicles? (?:over|towing|pulling)|vehicles? with trailers)';

/** Sorts one paragraph. Anything it isn't sure of comes back "unknown". */
export function judgeParagraph(raw) {
  let t = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ')
    .replace(/^\*+\s*for (?:east|west)bound traffic:\s*/, '')
    .replace(/permit loads are prohibited/g, '').trim();
  const without = t.replace(DOUBLES_ONLY, ' ');
  if (without !== t) {
    t = without;
    // Something else is restricted in the same breath: don't guess.
    if (/closed|prohibit|held|holding|stopped|turned|chains?|trucks?|tractor|semi|trailers?|vehicles?|\band\b|\bor\b|\bexcept/.test(t)) return 'unknown';
    return 'note';
  }

  if (/no (?:traffic )?restrictions are reported/.test(t)) return 'open';
  if (/reopen|has been lifted|will be|nightly|\bthru\b|\bfrom \d{3,4} ?hrs|\bnot closed\b|\bexcept (?:for )?(?:trucks|local)/.test(t)) return 'unknown';

  // Trucks turned back or held while others may pass.
  if (/single[- ](?:drive|axle)/.test(t)) return 'unknown';
  if (new RegExp(`(?:closed|prohibited) (?:(?:east|west)bound )?(?:to|for) (?:all |any )?${TRUCKS}`).test(t)
    || new RegExp(`${TRUCKS}[^.]{0,40} (?:are|is) (?:currently )?(?:not (?:allowed|permitted|advised)|prohibited|closed|being (?:held|stopped|turned))`).test(t)
    || /\btraffic is (?:currently )?being (?:held|stopped)/.test(t)
    || /\b(?:holding|turning)(?: around)? (?:all )?(?:trucks|traffic)/.test(t)) return 'held';

  if (/\bclosed\b/.test(t)) {
    if (/\b(?:ramps?|lanes?|shoulder|rest area|exits?|vista point)\b[^.]{0,60}\bclosed\b/.test(t)) return 'note';
    if (/^(?:the )?(?:(?:east|west)bound )?(?:(?:traffic|i[- ]?80|road|roadway|highway) )?is closed (?:to (?:all )?traffic|from|at|in|between|(?:east|west)bound|near|\d)/.test(t) && PLACES.test(t)) return 'closed';
    return 'unknown';
  }

  if (/must have maximum chains|max(?:imum)? chains (?:are )?required|maximum chain (?:requirements|controls)/.test(t)) return 'max';
  if (/^chains (?:or traction devices )?are required/.test(t)) return 'chains';
  if (/(?:required to stop|must stop) at the brake check/.test(t)) return 'note';
  if (/^please research chain control locations/.test(t)) return 'note';
  if (/not recommended for|advisory is in effect/.test(t) && !/prohibit|not (?:allowed|permitted)/.test(t)) return 'note';

  // Nothing recognised. If it smells like a restriction, don't call the road open.
  return /truck|tractor|trailer|chain|held|hold|prohibit|permitted|allowed|restrict|turned|escort|meter|stopped|block|impass/.test(t) ? 'unknown' : 'note';
}

function judgeReport(report, direction, now) {
  const time = report?.asOf ?? null;
  const fresh = isFresh(time, MAX_AGE.report, now);
  if (!report?.paragraphs?.length) return { level: 'unknown', time, why: 'Caltrans road report is missing', lines: [] };
  if (!fresh) return { level: 'unknown', time, why: 'Caltrans road report is out of date', lines: [] };
  const mine = report.paragraphs.filter((p) => directionsOf(p).includes(direction))
    .map((text) => ({ text, level: judgeParagraph(text) }));
  if (!mine.length) return { level: 'unknown', time, why: 'Caltrans road report says nothing for this direction', lines: [] };
  const level = worst(mine.map((p) => p.level));
  return {
    level: level === 'note' ? 'open' : level, time, lines: mine,
    why: level === 'unknown' ? 'Caltrans’ wording can’t be sorted safely. Read it below' : null,
  };
}

/** Of several copies of one feed, the one Caltrans stamped last. Copies with no time don't count. */
export const newest = (copies) => copies.filter((c) => Number.isFinite(c?.asOf))
  .reduce((a, b) => (a && a.asOf >= b.asOf ? a : b), null);

// ---------- the answer ----------

/** Both sources have to be fresh and agree nothing worse is going on before this says No chains or a chain level. */
export function judgeDirection({ rows, report }, direction, now) {
  const chain = judgeChain(rows ?? [], direction, now);
  const text = judgeReport(report, direction, now);
  const level = worst([chain.level, text.level]);
  let why = null;
  if (level === 'unknown') why = [text.why, chain.why].filter(Boolean).join('. ');
  if (level === 'chains') why = 'Chains are required, but Caltrans doesn’t say max for trucks';
  // One says this truck can't go, the other says it can. The stricter still wins, but the page has to say so.
  const stops = (s) => RANK[s.level] >= RANK.held, goes = (s) => ['open', 'chains', 'max'].includes(s.level);
  const conflict = (stops(chain) && goes(text)) || (stops(text) && goes(chain));
  return { direction, state: level, why, conflict, chain, report: text };
}

// ---------- cameras ----------

export const D3 = 'https://cwwp2.dot.ca.gov/data/d3';

/** I-80 cameras in range, east to west: the order a westbound load meets them. */
export function parseCams(json) {
  if (!Array.isArray(json?.data)) throw new Error('unexpected format');
  return json.data.map((x) => x.cctv).filter((c) => c?.location?.route === 'I-80').map((c) => ({
    name: String(c.location.locationName), lat: parseFloat(c.location.latitude), lon: parseFloat(c.location.longitude),
    inService: String(c.inService).toLowerCase() === 'true', url: String(c.imageData?.static?.currentImageURL ?? ''),
  })).filter((c) => milesFromSummit(c.lat, c.lon) <= 65 && c.url.startsWith(`${D3}/cctv/image/`)).sort((a, b) => b.lon - a.lon);
}

// ---------- message signs ----------

/** CSV with quoted fields. Returns one object per row, keyed by the header. */
export function parseCsv(text) {
  const rows = [[]];
  for (const [, quoted, plain, end] of String(text ?? '').matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    rows.at(-1).push(quoted === undefined ? plain : quoted.replace(/""/g, '"'));
    if (end !== ',') rows.push([]);
  }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const signName = (s) => s.replace(/_/g, ' ').replace(/^\d+ - /, '').replace(/^EMS - \w+ \/ /, '').replace(/ \/ [EW]B \([^)]*\)$/, '').trim();

/** Caltrans' roadside message signs on I-80 in range. Shown word for word; they don't change the answer. */
export function parseSigns(text) {
  const all = parseCsv(text);
  if (!all.length || !('phase1Line1' in all[0])) throw new Error('unexpected format');
  return all.filter((r) => r.route === 'I-80').map((r) => ({
    id: r.index, name: signName(r.locationName), direction: r.direction, lat: parseFloat(r.latitude), lon: parseFloat(r.longitude),
    inService: r.inService.toLowerCase() === 'true',
    pages: [1, 2].map((p) => [1, 2, 3].map((l) => r[`phase${p}Line${l}`].trim()).filter((t) => t && t !== 'Not Reported').join(' ')).filter(Boolean),
    time: pacificTime(r.recordDate, r.recordTime), changed: pacificTime(r.messageDate, r.messageTime),
  })).filter((s) => milesFromSummit(s.lat, s.lon) <= 65);
}

/** One direction's signs, in the order a driver meets them. */
export const signsAlong = (signs, direction) => signs.filter((s) => s.direction === direction)
  .sort((a, b) => (direction === 'West' ? b.lon - a.lon : a.lon - b.lon));

// ---------- lane closures ----------

const yes = (v) => String(v).toLowerCase() === 'true';
const epoch = (v) => (Number(v) > 0 ? Number(v) * 1000 : null);

/** I-80 closures in range that are under way or start within a week. Run by the snapshot: the feed is about 700 KB. */
export function parseClosures(json) {
  if (!Array.isArray(json?.data)) throw new Error('unexpected format');
  const all = json.data.map((x) => x.lcs).filter((c) => c?.closure && c.location?.begin);
  const times = all.map((c) => epoch(c.recordTimestamp?.recordEpoch));
  const asOf = times.length && times.every(Boolean) ? Math.min(...times) : null;
  const closures = all.filter(({ location: { begin: b } }) => b.beginRoute === 'I-80'
    && milesFromSummit(parseFloat(b.beginLatitude), parseFloat(b.beginLongitude)) <= 65).map(({ location: { begin: b, end: e = {}, travelFlowDirection }, closure: c }) => {
    const t = c.closureTimestamp ?? {};
    const from = b.beginLocationName || b.beginFreeFormDescription, to = e.endLocationName || e.endFreeFormDescription;
    // "Route 80" as an end just means the highway side of a ramp.
    const ends = [...new Set([from, to])].filter((p) => p && p !== 'Route 80');
    return {
      where: ends.join(' to ') || 'I-80', near: b.beginNearbyPlace || '', direction: travelFlowDirection, facility: c.facility,
      full: c.typeOfClosure === 'Full', lanes: String(c.lanesClosed ?? ''), total: String(c.totalExistingLanes ?? ''), work: c.typeOfWork || '',
      active: yes(c.code1097?.isCode1097), over: yes(c.code1098?.isCode1098) || yes(c.code1022?.isCode1022), // 1098 finished, 1022 cancelled
      start: epoch(t.closureStartEpoch), end: yes(t.isClosureEndIndefinite) ? null : epoch(t.closureEndEpoch),
    };
  }).filter((c) => !c.over && (c.active || ((c.end ?? Infinity) > asOf && c.start <= asOf + 7 * 24 * 60 * MIN)))
    .map(({ over, ...c }) => c);
  return { asOf, closures };
}

/** Under way and planned, westbound first. Repeats of the same work are one entry with several times. */
export function sortClosures(saved, now) {
  const time = saved?.asOf ?? null;
  if (!Array.isArray(saved?.closures) || !isFresh(time, MAX_AGE.closures, now)) return { ok: false, time, active: [], planned: [] };
  const by = new Map();
  for (const { start, end, ...c } of saved.closures) {
    const key = JSON.stringify(c);
    if (!by.has(key)) by.set(key, { ...c, times: [] });
    by.get(key).times.push({ start, end });
  }
  const rank = (c) => (c.direction === 'West' ? 0 : 1);
  const all = [...by.values()];
  for (const c of all) c.times.sort((a, b) => a.start - b.start);
  all.sort((a, b) => rank(a) - rank(b) || a.times[0].start - b.times[0].start);
  return { ok: true, time, active: all.filter((c) => c.active), planned: all.filter((c) => !c.active) };
}

// ---------- weather alerts ----------

export function parseAlerts(json, now) {
  const time = Date.parse(json?.updated ?? '');
  if (!Array.isArray(json?.features) || !isFresh(time, MAX_AGE.alerts, now)) {
    return { ok: false, time: Number.isFinite(time) ? time : null, alerts: [] };
  }
  const alerts = json.features.map((f) => f.properties)
    .filter((p) => p && p.status === 'Actual' && p.messageType !== 'Cancel')
    .map((p) => ({
      id: p.id, event: p.event, severity: p.severity, headline: p.headline, area: p.areaDesc,
      starts: Date.parse(p.onset ?? p.effective ?? ''), ends: Date.parse(p.ends ?? p.expires ?? ''),
    }))
    .filter((a) => !(a.ends < now));
  return { ok: true, time, alerts };
}
