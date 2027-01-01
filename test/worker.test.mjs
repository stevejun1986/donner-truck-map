// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.js';

const PAGE = 'https://stevejun1986.github.io';
const ask = (path, { method = 'GET', origin = PAGE } = {}) =>
  worker.fetch(new Request(`https://w.example${path}`, { method, headers: { Origin: origin } }));

test('the Worker passes on two fixed files and nothing else', async (t) => {
  const asked = [];
  let fail = true;
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(url); return fail ? new Response('', { status: 500 }) : new Response('body'); });

  assert.equal((await ask('/road-report')).status, 502, 'a Caltrans failure is reported');
  fail = false;
  const ok = await ask('/road-report');
  assert.equal(ok.status, 200, 'and not remembered');
  assert.equal(await ok.text(), 'body');
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), PAGE);
  await ask('/road-report');
  assert.equal(asked.length, 2, 'a good copy is shared for a minute');
  assert.equal((await ask('/closures')).status, 200);

  assert.equal((await ask('/road-report', { origin: 'https://other.example' })).headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await ask('/road-report', { method: 'POST' })).status, 405);
  for (const p of ['/', '/constructor', '/https://example.com', '/road-report/x?url=https://example.com']) assert.equal((await ask(p)).status, 404, p);
  assert.ok(asked.every((u) => /^https:\/\/(roads|cwwp2)\.dot\.ca\.gov\//.test(u)));
});
