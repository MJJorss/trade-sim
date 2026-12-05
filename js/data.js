// Loading the public index and the sealed files. Decrypted data is kept in memory only.
import { deriveKey, unseal, unsealJSON } from './crypto.js';

const CHECK_TEXT = 'trade-sim:ok';
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

// data/ next to the app; on a local test server ?data=<folder> points at a test build.
export function dataBase(loc = globalThis.location) {
  const d = loc && new URL(loc.href).searchParams.get('data');
  if (d && LOCAL.includes(loc.hostname)) return d.replace(/\/?$/, '/');
  return 'data/';
}

async function get(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

export class Vault {
  constructor(base = dataBase()) {
    this.base = base;
    this.key = null;
    this.idx = null;
  }

  async index() {
    if (!this.idx) this.idx = JSON.parse(new TextDecoder().decode(await get(this.base + 'games/index.json')));
    return this.idx;
  }

  async keyFrom(passphrase) {
    const k = (await this.index()).kdf;
    return deriveKey(passphrase, k.salt, k.rounds);
  }

  // true if this key opens the check file (right passphrase for this build)
  async tryKey(key) {
    try {
      const txt = new TextDecoder().decode(await unseal(key, 'games/check', await get(this.base + 'games/check.bin')));
      if (txt !== CHECK_TEXT) return false;
      this.key = key;
      return true;
    } catch (e) {
      if (e.name === 'OperationError') return false;    // wrong key
      throw e;                                           // network or file problem
    }
  }

  async open(name) {
    return unsealJSON(this.key, name, await get(this.base + name + '.bin'));
  }

  rules() { return this.open('games/rules'); }
  game(id) { return this.open(`games/${id}`); }
  reveal(id) { return this.open(`reveal/${id}`); }
}
