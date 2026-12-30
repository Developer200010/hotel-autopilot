// Thin, rate-limited client for the hotel API.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependencies).
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const BASE = (process.env.HOTEL_API_BASE || 'https://ai-interview.azzurrohotels.com/api/hotel/v1').replace(/\/$/, '');
const KEY = process.env.HOTEL_API_KEY;
if (!KEY) {
  console.error('Missing HOTEL_API_KEY. Copy .env.example to .env and add your key.');
  process.exit(1);
}

const MIN_GAP_MS = 230; // ~4.3 requests/second, safely under the 5/s limit
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let chain = Promise.resolve();
let lastAt = 0;
let hotelTime = null;

export const getHotelTime = () => hotelTime;

// Every request waits for its turn so we never exceed the rate limit.
function slot() {
  const p = chain.then(async () => {
    const wait = lastAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
  });
  chain = p.catch(() => {});
  return p;
}

export async function request(method, pathname, body, retries = 3) {
  for (let attempt = 0; ; attempt++) {
    await slot();
    let res;
    let data;
    try {
      res = await fetch(BASE + pathname, {
        method,
        headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
      });
      const text = await res.text();
      try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    } catch (err) {
      if (attempt < retries) { await sleep(400 * 2 ** attempt); continue; }
      throw err;
    }
    if (data && typeof data === 'object' && data.hotel_time) hotelTime = data.hotel_time;
    if (res.ok) return data;
    // Old system: back off gently on overload / server errors.
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const ra = Number(res.headers.get('retry-after'));
      await sleep(ra > 0 ? ra * 1000 : 500 * 2 ** attempt);
      continue;
    }
    const e = new Error(`${method} ${pathname} -> ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
    e.status = res.status;
    e.data = data;
    throw e;
  }
}

export const get = (p) => request('GET', p);
export const post = (p, body) => request('POST', p, body);

// Pull the array out of a response whatever its wrapper key is.
export function arr(res, key) {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res[key])) return res[key];
  return (res && Object.values(res).find(Array.isArray)) || [];
}
