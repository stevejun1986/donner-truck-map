// SPDX-License-Identifier: GPL-3.0-or-later
// Address of the Cloudflare Worker in worker/, with no slash at the end. Also add it
// to connect-src in index.html. While empty, the page uses only the saved copies.
export const WORKER = 'https://donner-feeds.sierrafeeds.workers.dev';
