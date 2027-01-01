// SPDX-License-Identifier: GPL-3.0-or-later
import { readdirSync, readFileSync as readPageFile } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LABEL, MAX_AGE, directionsOf, groupPoints, isFresh, judgeCode, judgeDirection, judgeParagraph,
  pacificTime, parseAlerts, parseCams, parseChain, parseClosures, parseCsv, parseReport, parseSigns, signsAlong, sortClosures, newest,
} from '../js/status.js';

const read = (f) => readFileSync(new URL(`fixtures/${f}`, import.meta.url), 'utf8');
const realRows = parseChain(JSON.parse(read('chain-2026-12-31.json')));
const realReport = parseReport(read('road-report-2026-12-31.html'));
const NOW = Date.parse('2026-12-31T21:48:00Z'); // 1:48 PM Pacific
const MIN = 60_000;

const rows = (code = 'R-0', time = NOW) => ['East', 'West'].flatMap((direction) =>
  Array.from({ length: 10 }, (_, i) => ({ direction, name: `P${i}`, lat: 39, lon: -120, code, text: code, inService: true, time })));
const report = (...paragraphs) => ({ asOf: NOW, paragraphs });
const CLEAR = 'No traffic restrictions are reported for this area.';
const state = (r, rep, dir = 'East', now = NOW) => judgeDirection({ rows: r, report: rep }, dir, now).state;
// What the road report alone says. It sets the flag, not the box.
const reported = (rep, dir = 'East', now = NOW) => judgeDirection({ rows: rows('R-0', now), report: rep }, dir, now).report.level;
const flag = (r, rep, dir = 'East', now = NOW) => judgeDirection({ rows: r, report: rep }, dir, now).flag;
const DOUBLES = 'Is closed to all single drive axle tractors pulling doubles from Applegate (Placer Co) to the Nevada State Line';

test('the real closure of Dec 31, 2026 reads closed both ways', () => {
  assert.equal(realReport.asOf, Date.parse('2026-12-31T21:47:00Z'));
  assert.equal(realReport.paragraphs.length, 8);
  for (const d of ['East', 'West']) {
    assert.equal(state(realRows, realReport, d), 'closed');
    assert.equal(state(realRows, null, d), 'closed', 'from the chain feed alone');
    assert.equal(reported(realReport, d), 'closed', 'in the report too');
    assert.equal(flag(realRows, realReport, d), null);
  }
});

test('clear and fresh reads open', () => assert.equal(state(rows(), report(CLEAR)), 'open'));

test('old data is never open', () => {
  assert.equal(state(rows('R-0', NOW - MAX_AGE.chain - MIN), report(CLEAR)), 'unknown');
  assert.equal(reported({ ...report(CLEAR), asOf: NOW - MAX_AGE.report - MIN }), 'unknown');
  const one = rows(); one[0].time = NOW - MAX_AGE.chain - MIN;
  assert.equal(state(one, report(CLEAR)), 'unknown', 'one old sign is enough');
  assert.equal(state(realRows, realReport, 'East', NOW + 60 * MIN), 'unknown', 'an old closure is not kept either');
});

test('missing or broken data is never open', () => {
  for (const r of [[], undefined, rows().slice(0, 3), rows('R-0', null), rows('R-0', NaN), rows('R-0', NOW + 60 * MIN)]) {
    assert.equal(state(r, report(CLEAR)), 'unknown');
  }
  for (const rep of [null, undefined, {}, report(), { asOf: null, paragraphs: [CLEAR] }, { asOf: NOW }]) {
    assert.equal(reported(rep), 'unknown');
    assert.equal(flag(rows(), rep), 'Road report unknown');
    assert.equal(state(rows('MAX'), rep), 'max', 'the signs still answer');
  }
  const off = rows(); off[0].inService = false;
  assert.equal(state(off, report(CLEAR)), 'unknown', 'a sign out of service');
  assert.deepEqual(parseChain(null), []);
  assert.deepEqual(parseReport('<html>Error</html>'), { asOf: null, paragraphs: [] });
  assert.deepEqual(parseReport(undefined), { asOf: null, paragraphs: [] });
});

test('a doubles-only closure is not a closure for this truck', () => {
  assert.equal(judgeParagraph(DOUBLES), 'note');
  assert.equal(judgeParagraph(`${DOUBLES} - Due to traction concerns`), 'note');
  assert.equal(reported(report(DOUBLES)), 'open');
  assert.equal(flag(rows('MAX'), report(DOUBLES)), null);
  assert.equal(state(rows('TTSD'), report(DOUBLES)), 'open');
});

test('doubles wording mixed with anything else is not waved through', () => {
  assert.equal(judgeParagraph('Is closed to all single drive axle tractors pulling doubles and all tractor-semitrailer combinations at Applegate'), 'unknown');
  assert.equal(judgeParagraph(`${DOUBLES} - Trucks are being held at Applegate`), 'unknown');
  assert.equal(judgeParagraph('Is closed to all single drive axle tractors at Applegate'), 'unknown');
  assert.equal(judgeParagraph('Is closed to all doubles at Applegate'), 'unknown');
  assert.equal(reported(report(DOUBLES, 'Is closed from Colfax (Placer Co) to the Nevada State line')), 'closed');
});

test('the real report of Jan 1, 2027: closed to semis, doubles held', () => {
  const rep = parseReport(read('road-report-2027-01-01.html'));
  const now = rep.asOf + MIN;
  const held = rep.paragraphs.find((p) => /double trailers/.test(p));
  const semis = rep.paragraphs.find((p) => /closed westbound/.test(p));
  assert.equal(judgeParagraph(held), 'note', held);
  assert.equal(judgeParagraph(semis), 'held', semis);
  for (const d of ['East', 'West']) {
    assert.equal(reported(rep, d, now), 'held');
    assert.equal(state(rows('MAX', now), rep, d, now), 'max', 'the box follows the signs');
    assert.equal(flag(rows('MAX', now), rep, d, now), 'Road report: no trucks');
  }
  const doublesOnly = { ...rep, paragraphs: [held, CLEAR] };
  assert.equal(reported(doublesOnly, 'West', now), 'open');
  // The same words about anything more than doubles still count.
  assert.equal(judgeParagraph(held.replace(' towing double trailers', '')), 'unknown');
  assert.equal(judgeParagraph(`${held} - All trucks are being held`), 'unknown');
  assert.equal(judgeParagraph('Is closed westbound to all traffic at Truckee (Nevada Co)'), 'closed');
});

test('report wording', () => {
  const cases = {
    held: ['Is closed to all tractor-semitrailer combinations from Applegate (Placer Co) to the Nevada State Line',
      'Eastbound trucks are being held at Applegate (Placer Co)', 'Westbound traffic is being held at Truckee',
      'Is closed to all trucks from Applegate to the Nevada State Line'],
    closed: ['Is closed from Colfax (Placer Co) to the Nevada State line at 1332 hrs on 12/31/26 - Due to spinouts',
      '**For Westbound Traffic: Is closed at Truckee (Nevada Co) - Due to a collision'],
    max: ['Eastbound trucks are being screened at Applegate (Placer Co) - Drivers must have maximum chains in their possession in order to proceed - Permit loads are prohibited'],
    note: ['All westbound trucks are required to stop at the brake check area 0.5 mi west of Nyack (Placer Co)',
      'The eastbound off-ramp at Colfax is closed'],
    unknown: ['Is closed from 2100 hrs on 1/4/27 thru 0500 hrs at Colfax', 'Is closed at some place nobody has heard of',
      'Trucks are doing something new at Applegate', 'Has reopened to trucks at Colfax',
      'Westbound trucks must carry chains'],
  };
  for (const [want, list] of Object.entries(cases)) for (const t of list) assert.equal(judgeParagraph(t), want, t);
});

test('a direction only gets its own news; undirected news counts for both', () => {
  const rep = report('Westbound trucks are being held at Mogul', CLEAR);
  assert.equal(reported(rep, 'West'), 'held');
  assert.equal(reported(rep, 'East'), 'open');
  assert.deepEqual(directionsOf('Is closed at Colfax'), ['West', 'East']);
});

test('chains without a truck level say so, and never no chains', () => {
  const a = judgeDirection({ rows: rows('R-2'), report: report(CLEAR) }, 'West', NOW);
  assert.equal(a.state, 'chains');
  assert.match(a.why, /doesn’t say max/);
  assert.equal(state([...rows('R-2'), ...rows('MAX')], report(CLEAR)), 'max');
});

test('chain codes', () => {
  assert.equal(judgeCode('RC'), 'closed');
  assert.equal(judgeCode('TTA'), 'held');
  for (const c of ['', undefined, 'Not Reported', 'ESC', 'VM', 'NEW', 'constructor']) assert.equal(judgeCode(c), 'unknown');
});

test('a code that contradicts its own wording is unknown', () => {
  const r = rows('MAX'); r[0].text = 'Closed to traffic.';
  assert.equal(state(r, report(CLEAR)), 'unknown');
});

test('signs at one place share a marker, worst first', () => {
  const p = groupPoints(realRows, NOW).find((x) => x.name === 'Truckee' && x.direction === 'West');
  assert.equal(p.signs.length, 2);
  assert.equal(p.level, 'closed');
});

test('a point keeps its id when the feed refreshes, so its bubble finds the new reading', () => {
  const later = NOW + 16 * MIN;
  const before = groupPoints(realRows, NOW);
  const after = groupPoints(realRows.map((r) => ({ ...r, time: r.time + 16 * MIN })), later);
  assert.deepEqual(after.map((p) => p.id), before.map((p) => p.id));
  assert.equal(new Set(after.map((p) => p.id)).size, after.length);
  assert.deepEqual(after.map((p) => p.level), before.map((p) => p.level));
});

test('camera list keeps only nearby I-80 cameras with a Caltrans picture', () => {
  const cam = (name, longitude, route = 'I-80', url = 'https://cwwp2.dot.ca.gov/data/d3/cctv/image/a/a.jpg') => ({ cctv: {
    inService: 'true', location: { route, locationName: name, latitude: '39.32', longitude }, imageData: { static: { currentImageURL: url } } } });
  const got = parseCams({ data: [cam('East', '-120.2'), cam('West', '-120.6'), cam('Far', '-122.5'), cam('Other road', '-120.3', 'US-50'),
    cam('Other site', '-120.3', 'I-80', 'https://example.com/a.jpg'), {}] });
  assert.deepEqual(got.map((c) => c.name), ['East', 'West']);
  assert.throws(() => parseCams({}));
});

test('closures and holds at the state line count, and every answer has a label', () => {
  assert.equal(reported(report('Is closed at the Nevada State Line')), 'closed');
  assert.equal(reported(report('Westbound trucks are being held at the Nevada State Line'), 'West'), 'held');
  for (const s of ['open', 'chains', 'max', 'held', 'closed', 'unknown']) assert.ok(LABEL[s], s);
});

test('CSV with quotes, commas, empty fields and either line ending', () => {
  assert.deepEqual(parseCsv('a,b,c\r\n1,"x, ""y"" z",\r\n,,3\n'), [{ a: '1', b: 'x, "y" z', c: '' }, { a: '', b: '', c: '3' }]);
  assert.deepEqual(parseCsv(''), []);
});

test('message signs read word for word, in travel order', () => {
  const signs = parseSigns(read('signs-2026-12-31.csv'));
  assert.equal(signs.length, 21);
  const west = signsAlong(signs, 'West'), east = signsAlong(signs, 'East');
  assert.equal(west.length + east.length, signs.length, 'no sign is dropped');
  assert.equal(west[0].name, 'Prosser Village Rd');
  assert.deepEqual(west[0].pages, ['ROAD CLOSED 5 MILES AHEAD SPINOUTS', 'ALL VEHICLES MUST TAKE EXIT']);
  assert.deepEqual(east.find((s) => s.name === 'Gilardi Rd').pages, ['ROAD CLOSED AT COLFAX SPINOUTS', 'TURNING ALL TRUCKS AT APPLEGATE']);
  assert.deepEqual(west.find((s) => s.name === 'Eagle Lakes Rd').pages, []);
  assert.equal(west.find((s) => s.name === 'Cisco Grove').inService, false);
  assert.ok(signs.every((s) => Number.isFinite(s.time) && s.pages.length <= 2));
  assert.throws(() => parseSigns('<html>Error</html>'));
  assert.throws(() => parseSigns(''));
});

test('closures: under way, planned, westbound first, and never kept when old', () => {
  const raw = JSON.parse(read('closures-2026-12-31.json'));
  const saved = parseClosures(raw);
  assert.equal(saved.asOf, Date.parse('2026-12-31T22:38:01Z'));
  const r = sortClosures(saved, saved.asOf + MIN);
  assert.deepEqual(r.active.map((c) => [c.where, c.direction, c.times[0].end]),
    [['Donner Summit Rest Area (WB)', 'West', null], ['Donner Summit Rest Area (EB)', 'East', null]]);
  assert.ok(r.planned.length > 0 && r.planned[0].direction === 'West');
  assert.equal(sortClosures(saved, saved.asOf + MAX_AGE.closures + MIN).ok, false);
  for (const bad of [null, undefined, {}, { asOf: null, closures: [] }]) assert.equal(sortClosures(bad, NOW).ok, false);
  assert.equal(parseClosures({ data: [] }).asOf, null);
  assert.throws(() => parseClosures({}));
  for (const code of ['code1098', 'code1022']) {
    const done = structuredClone(raw);
    for (const x of done.data) x.lcs.closure[code] = { [`isCode${code.slice(4)}`]: 'true' };
    assert.equal(parseClosures(done).closures.length, 0, `${code} is over`);
  }
});

test('Pacific time, summer, winter and the repeated hour', () => {
  assert.equal(pacificTime('2026-12-31', '13:43:02'), Date.parse('2026-12-31T21:43:02Z'));
  assert.equal(pacificTime('2026-07-01', '13:00'), Date.parse('2026-07-01T20:00:00Z'));
  assert.equal(pacificTime('2026-11-01', '01:30:00'), Date.parse('2026-11-01T08:30:00Z'));
  for (const bad of [['', ''], [undefined, undefined], ['Not Reported', '01:00:00'], ['2026-03-08', '02:30:00']]) assert.equal(pacificTime(...bad), null);
  assert.equal(isFresh(null, MIN, NOW), false);
});

test('alerts: old or missing is not "no alerts"', () => {
  const f = { properties: { id: 'a', status: 'Actual', messageType: 'Alert', event: 'Blizzard Warning', ends: '2027-01-02T04:00:00-08:00' } };
  const at = (m) => new Date(NOW - m * MIN).toISOString();
  assert.equal(parseAlerts({ updated: at(1), features: [f] }, NOW).alerts.length, 1);
  assert.equal(parseAlerts({ updated: at(1), features: [] }, NOW).ok, true);
  assert.equal(parseAlerts({ updated: at(20), features: [] }, NOW).ok, false);
  assert.equal(parseAlerts({ features: [] }, NOW).ok, false);
  assert.equal(parseAlerts(undefined, NOW).ok, false);
});

test('the newest copy wins, and a copy with no time never does', () => {
  const old = { asOf: 1 }, recent = { asOf: 2 };
  assert.equal(newest([old, recent]), recent);
  assert.equal(newest([recent, old, undefined, null, { asOf: null }]), recent);
  assert.equal(newest([{ asOf: null, paragraphs: [] }, undefined]), null);
});

test('a road report that differs is flagged on the box', () => {
  const shut = report('Is closed from Colfax (Placer Co) to the Nevada State line');
  for (const code of ['R-0', 'R-2', 'MAX', 'NEW']) assert.equal(flag(rows(code), shut), 'Road report: no trucks', code);
  assert.equal(flag(rows('RC'), report(CLEAR)), 'Road report disagrees');
  assert.equal(flag(rows('TTA'), shut), null);
  assert.equal(flag(rows('MAX'), report(CLEAR)), null);
});

test('each box matches the worst map pin in its direction', () => {
  const order = ['note', 'open', 'chains', 'max', 'unknown', 'held', 'closed'];
  const variants = [realRows, rows(), rows('R-2'), rows('MAX'), rows('TTA'), [...rows(), ...rows('NEW')], realRows.map((r) => ({ ...r, time: 0 }))];
  for (const v of variants) for (const d of ['East', 'West']) {
    const pins = groupPoints(v, NOW).filter((p) => p.direction === d).map((p) => p.level);
    assert.equal(state(v, realReport, d), pins.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0]);
  }
});

test('"from A to B" without a direction word is read in travel order', () => {
  const rep = parseReport(read('road-report-2027-01-01.html'));
  const find = (re) => rep.paragraphs.find((p) => re.test(p));
  assert.deepEqual(directionsOf(find(/^Is closed to all tractor-semitrailer/)), ['East']);
  assert.deepEqual(directionsOf(find(/^Chains are required/)), ['West']);
  assert.deepEqual(directionsOf(find(/^Is closed westbound/)), ['West']);
  // Full closures, unsorted wording and anything without two known places stay both ways.
  for (const t of ['Is closed from Colfax (Placer Co) to the Nevada State line', 'Trucks are doing something new from Colfax to Truckee',
    'Is closed to all trucks at Applegate', 'Is closed to all trucks from Applegate to somewhere',
    'Is closed to all trucks in both directions from Applegate to Truckee']) assert.deepEqual(directionsOf(t), ['West', 'East'], t);
});

test('the new-version check covers every script', () => {
  const app = readPageFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const files = /const FILES = \[(.*)\]/.exec(app)[1];
  for (const f of readdirSync(new URL('../js/', import.meta.url))) assert.ok(files.includes(`'js/${f}'`), f);
});
