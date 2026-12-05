// Opening the sealed game files: AES-256-GCM, key from the passphrase with PBKDF2-SHA256.
// File layout (see build/build_games.py): "TSG1" | 12-byte nonce | ciphertext + tag; the
// additional data is the file's path without ".bin"; the plaintext is gzip.
// Runs in the browser and in Node (tests): only WebCrypto and the built-in gzip are used.

const MAGIC = [0x54, 0x53, 0x47, 0x31];
const enc = new TextEncoder();

export function b64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// The key can decrypt but can never be read back out (extractable = false).
export async function deriveKey(passphrase, saltB64, rounds) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64ToBytes(saltB64), iterations: rounds },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

export async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Throws on a wrong key, a damaged file or a file opened under the wrong name.
export async function unseal(key, name, buf) {
  const b = new Uint8Array(buf);
  if (b.length < 32 || MAGIC.some((m, i) => b[i] !== m)) throw new Error(`${name}: not a Trade Sim file`);
  const z = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b.subarray(4, 16), additionalData: enc.encode(name) }, key, b.subarray(16));
  return gunzip(new Uint8Array(z));
}

export async function unsealJSON(key, name, buf) {
  return JSON.parse(new TextDecoder().decode(await unseal(key, name, buf)));
}
