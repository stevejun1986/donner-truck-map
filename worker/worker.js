// SPDX-License-Identifier: GPL-3.0-or-later
// Cloudflare Worker: passes two public Caltrans files to the page, which can't
// read the first itself and would find the second too big. It judges nothing and
// stores nothing about visitors. The page decides whether the data is too old.
const FEEDS = {
  '/road-report': { url: 'https://roads.dot.ca.gov/roadscell.php?roadnumber=80', type: 'text/html; charset=utf-8', keep: 60_000 },
  '/closures': { url: 'https://cwwp2.dot.ca.gov/data/d3/lcs/lcsStatusD03.json', type: 'application/json', keep: 120_000 },
};
const PAGES = ['https://stevejun1986.github.io', 'http://localhost:8080'];

// One copy per feed for a minute or two, so many open pages don't mean many requests to Caltrans.
// Only finished text is kept: Workers can't share a download in progress between requests.
const copies = new Map();
async function load(path) {
  const { url, keep } = FEEDS[path];
  const have = copies.get(path);
  if (have && Date.now() - have.at < keep) return have.text;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'donner-truck-map' } });
  if (!res.ok) throw new Error(`Caltrans answered ${res.status}`);
  const text = await res.text();
  copies.set(path, { at: Date.now(), text });
  return text;
}

export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const origin = request.headers.get('Origin');
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
    if (PAGES.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
    const plain = { ...headers, 'Content-Type': 'text/plain; charset=utf-8' };

    if (request.method !== 'GET') return new Response('GET only', { status: 405, headers: { ...plain, Allow: 'GET' } });
    if (!Object.hasOwn(FEEDS, path)) return new Response('Not found', { status: 404, headers: plain });
    try {
      // The sandbox policy keeps Caltrans' page inert if someone opens this address directly.
      return new Response(await load(path), { headers: { ...headers, 'Content-Type': FEEDS[path].type, 'Content-Security-Policy': "default-src 'none'; sandbox" } });
    } catch (e) {
      console.warn(path, e.message);
      return new Response('Caltrans could not be reached', { status: 502, headers: plain });
    }
  },
};
