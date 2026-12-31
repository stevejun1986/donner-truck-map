// SPDX-License-Identifier: GPL-3.0-or-later
// Caltrans' road report can't be read from a browser on another site, so the
// scheduled job saves it for the page. The page decides whether it is too old.
// The camera list is saved too, because Caltrans' own copy is about 850 KB.
import { mkdir, writeFile } from 'node:fs/promises';
import { D3, parseCams, parseReport } from '../js/status.js';

const TRIES = 3;
async function get(url) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'donner-truck-map' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (i === TRIES) throw e;
      await new Promise((done) => setTimeout(done, i * 2000));
    }
  }
}

async function saveReport() {
  let out = { asOf: null, paragraphs: [] }, flag = 'w';
  try {
    out = parseReport(await get('https://roads.dot.ca.gov/roadscell.php?roadnumber=80'));
    if (!out.asOf || !out.paragraphs.length) console.warn('::warning::Road report layout not recognised');
  } catch (e) {
    console.warn(`::warning::Road report not fetched: ${e.message}`);
    flag = 'wx'; // keep an earlier report if there is one; it still ages out by its own time
  }
  // Written even when empty: the page then says unknown.
  try {
    await writeFile('data/road-report.json', JSON.stringify(out, null, 1), { flag });
    console.log(`Saved ${out.paragraphs.length} paragraphs, as of ${out.asOf && new Date(out.asOf).toISOString()}`);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    console.log('Kept the earlier road report');
  }
}

async function saveCams() {
  try {
    const cams = parseCams(JSON.parse(await get(`${D3}/cctv/cctvStatusD03.json`)));
    if (!cams.length) throw new Error('no cameras listed');
    await writeFile('data/cameras.json', JSON.stringify({ savedAt: Date.now(), cams }));
    console.log(`Saved ${cams.length} cameras`);
  } catch (e) {
    // Without this file the page reads Caltrans' list directly.
    console.warn(`::warning::Camera list not saved: ${e.message}`);
  }
}

await mkdir('data', { recursive: true });
await Promise.all([saveReport(), saveCams()]);
