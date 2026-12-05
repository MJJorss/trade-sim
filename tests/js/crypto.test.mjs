// node --test tests/js/   (needs a throwaway build + fixtures in .cache/testdata, see build/tests/make_js_fixtures.py)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { deriveKey, unseal } from '../../js/crypto.js';

const DIR = process.env.TRADE_SIM_TESTDATA || '.cache/testdata';
const have = existsSync(join(DIR, 'fixtures.json'));
const fx = have ? JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8')) : null;
const idx = have ? JSON.parse(readFileSync(join(DIR, 'games', 'index.json'), 'utf8')) : null;
const bin = name => readFileSync(join(DIR, name + '.bin'));
const sha = b => createHash('sha256').update(b).digest('hex');

test('decrypt: the app opens every sampled file byte for byte as Python wrote it', { skip: !have && 'no test build' }, async () => {
  const key = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  for (const [name, want] of Object.entries(fx.files)) {
    assert.equal(sha(await unseal(key, name, bin(name))), want, name);
  }
  assert.equal(new TextDecoder().decode(await unseal(key, 'games/check', bin('games/check'))), 'trade-sim:ok');
});

test('decrypt: wrong passphrase, wrong file name and a flipped byte are all refused', { skip: !have && 'no test build' }, async () => {
  const good = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  const bad = await deriveKey(fx.pass + 'x', idx.kdf.salt, idx.kdf.rounds);
  await assert.rejects(unseal(bad, 'games/check', bin('games/check')), { name: 'OperationError' });
  await assert.rejects(unseal(good, 'games/g002', bin('games/g001')), { name: 'OperationError' });
  const b = Buffer.from(bin('games/check'));
  b[b.length - 5] ^= 1;
  await assert.rejects(unseal(good, 'games/check', b), { name: 'OperationError' });
  await assert.rejects(unseal(good, 'games/check', Buffer.from('not a file at all, just text here')), /not a Trade Sim file/);
});
