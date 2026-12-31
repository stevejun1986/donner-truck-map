// SPDX-License-Identifier: GPL-3.0-or-later
// Caltrans' road report can't be read from a browser on another site, so the
// scheduled job saves it for the page. The page decides whether it is too old.
import { mkdir, writeFile } from 'node:fs/promises';
import { parseReport } from '../js/status.js';

const URL_ = 'https://roads.dot.ca.gov/roadscell.php?roadnumber=80';
let out = { asOf: null, paragraphs: [] };
try {
  const res = await fetch(URL_, { signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'donner-truck-map' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  out = parseReport(await res.text());
  if (!out.asOf || !out.paragraphs.length) console.warn('::warning::Road report layout not recognised');
} catch (e) {
  console.warn(`::warning::Road report not fetched: ${e.message}`);
}
// Written even when empty: the page then says unknown.
await mkdir('data', { recursive: true });
await writeFile('data/road-report.json', JSON.stringify(out, null, 1));
console.log(`Saved ${out.paragraphs.length} paragraphs, as of ${out.asOf && new Date(out.asOf).toISOString()}`);
