// Offline: the service worker, and keeping every game file on the device for play without a connection.
// Game files stay encrypted in the cache. Reveal files are never fetched ahead.
export const DATA_CACHE = 'ts-data-v1';     // the same name as in sw.js

export function registerWorker() {
  if (!('serviceWorker' in navigator) || !globalThis.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch(() => { /* the app still works online */ });
}

const gameUrl = (base, id) => new URL(`${base}games/${id}.bin`, location.href).href;

// How many of the given games are stored on this device.
export async function cachedGames(base, ids) {
  if (!globalThis.caches) return 0;
  const c = await caches.open(DATA_CACHE);
  const have = new Set((await c.keys()).map(r => r.url));
  return ids.filter(id => have.has(gameUrl(base, id))).length;
}

// Downloads and stores every game file not yet on the device. onStep(done, total) after each one.
export async function cacheAllGames(base, ids, onStep = () => {}) {
  const c = await caches.open(DATA_CACHE);
  const have = new Set((await c.keys()).map(r => r.url));
  const todo = ids.filter(id => !have.has(gameUrl(base, id)));
  let done = ids.length - todo.length;
  onStep(done, ids.length);
  for (const id of todo) {
    const url = gameUrl(base, id), res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`);
    await c.put(url, res);
    onStep(++done, ids.length);
  }
}
