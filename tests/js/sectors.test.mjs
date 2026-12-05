// Sector strength ranking (synthetic table) and, when a test build exists, its shape in real games.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { sectorRanks, listCounts, WEEK } from '../../js/sectors.js';
import { deriveKey, unsealJSON } from '../../js/crypto.js';

const row = (a, b, c) => [a, b, c];
const SEC = {
  from: 10, g: ['Auto', 'Banking', 'IT'],
  // r20 / r60 per day (rows = shown days 10..16)
  r20: [row(5, 1, -2), row(5, 1, -2), row(5, 1, -2), row(5, 1, -2), row(5, 1, -2), row(-3, 2, 9), row(-3, 2, 9)],
  r60: [row(5, 1, -2), row(5, 1, -2), row(5, 1, -2), row(5, 1, -2), row(5, 1, -2), row(-3, 2, 9), row(-3, null, 9)],
  n: [row(9, 8, 7), row(9, 8, 7), row(9, 8, 7), row(9, 8, 7), row(9, 8, 7), row(9, 8, 7), row(9, 8, 7)],
};

test('sectors: ranked on the average of r20 and r60, with the move over a week', () => {
  const d0 = sectorRanks({ sec: SEC }, 10);
  assert.deepEqual(d0.map(r => [r.g, r.rank, r.chg]), [['Auto', 1, null], ['Banking', 2, null], ['IT', 3, null]]);
  assert.equal(d0[0].score, 5);
  const d5 = sectorRanks({ sec: SEC }, 10 + WEEK);
  assert.deepEqual(d5.map(r => [r.g, r.rank, r.prev, r.chg]), [['IT', 1, 3, 2], ['Banking', 2, 2, 0], ['Auto', 3, 1, -2]]);
  // a group with a missing value that day is left out, and the rest close up
  const d6 = sectorRanks({ sec: SEC }, 16);
  assert.deepEqual(d6.map(r => [r.g, r.rank]), [['IT', 1], ['Auto', 2]]);
  // outside the table, or a file built before the table: nothing
  assert.deepEqual(sectorRanks({ sec: SEC }, 9), []);
  assert.deepEqual(sectorRanks({ sec: SEC }, 17), []);
  assert.deepEqual(sectorRanks({}, 12), []);
});

test('sectors: list counts by group', () => {
  const game = { list: () => [{ t: 'A' }, { t: 'B' }, { t: 'C' }],
                 byT: new Map([['A', { grp: 'IT' }], ['B', { grp: 'IT' }], ['C', { grp: null }]]) };
  assert.deepEqual([...listCounts(game, 0)], [['IT', 2]]);
});

const DIR = process.env.TRADE_SIM_TESTDATA || '.cache/testdata';
const have = existsSync(join(DIR, 'fixtures.json'));

test('sectors and Midcap candles in a test build', { skip: !have && 'no test build' }, async () => {
  const fx = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8'));
  const idx = JSON.parse(readFileSync(join(DIR, 'games', 'index.json'), 'utf8'));
  const key = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  for (const g of ['g001', 'g050', 'g100']) {
    const gm = await unsealJSON(key, `games/${g}`, readFileSync(join(DIR, 'games', g + '.bin')));
    const x = gm.index;
    for (let i = 0; i < x.c.length; i++) {
      assert.ok(x.h[i] + 0.011 >= Math.max(x.o[i], x.c[i]) && x.l[i] - 0.011 <= Math.min(x.o[i], x.c[i]), `${g} index bar ${i}`);
    }
    for (let d = 0; d < gm.play; d++) {
      const r = sectorRanks(gm, gm.lead + d);
      assert.ok(r.length >= 10, `${g} day ${d}: ${r.length} sectors`);
      assert.deepEqual(r.map(s => s.rank), r.map((_, k) => k + 1));
      assert.ok(r.filter(s => s.chg !== null).length >= r.length - 3, `${g} day ${d}: week-ago ranks missing`);
    }
    assert.equal(gm.sec.from, gm.lead - WEEK);
  }
});
