// The device keeps the derived key (never the passphrase) in IndexedDB. The key is a
// non-extractable CryptoKey: the browser can decrypt with it, but no script can read it out.
const DB = 'trade-sim', STORE = 'keys', ID = 'game-key';

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function tx(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { d.close(); res(req && req.result); };
    t.onerror = () => { d.close(); rej(t.error); };
  }));
}

export async function loadKey(salt) {
  try {
    const rec = await tx('readonly', s => s.get(ID));
    return rec && rec.salt === salt ? rec.key : null;    // a rebuild with a new salt needs the passphrase again
  } catch { return null; }
}

export function saveKey(key, salt) { return tx('readwrite', s => s.put({ key, salt }, ID)); }
export function forgetKey() { return tx('readwrite', s => s.delete(ID)); }
