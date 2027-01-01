// SPDX-License-Identifier: GPL-3.0-or-later
// For testing on your own computer: serves the page to this machine only, and
// refreshes the road report, closures and camera list every 10 minutes.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png',
};
// Only what the published site would hold.
const ALLOWED = /^(?:index\.html|style\.css|(?:js|data|vendor\/leaflet|vendor\/leaflet\/images)\/[\w.-]+)$/;

const snapshot = () => new Promise((done) => {
  spawn(process.execPath, ['scripts/snapshot.mjs'], { cwd: fileURLToPath(ROOT), stdio: 'inherit' }).on('close', done).on('error', done);
});

const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0].slice(1) || 'index.html';
  const type = TYPES[extname(path)];
  try {
    if (!ALLOWED.test(path) || !type) throw new Error('not served');
    const body = await readFile(new URL(path, ROOT));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other server first.` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', async () => {
  await snapshot();
  setInterval(snapshot, 10 * 60_000);
  console.log(`Open http://localhost:${PORT}  (Ctrl+C to stop)`);
});
