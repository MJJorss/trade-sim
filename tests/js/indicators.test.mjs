// The app's indicators must equal pandas' on the same shipped prices (fixtures from make_js_fixtures.py).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { deriveKey, unsealJSON } from '../../js/crypto.js';
import { computeStock, weeklyBars } from '../../js/indicators.js';

const DIR = process.env.TRADE_SIM_TESTDATA || '.cache/testdata';
const have = existsSync(join(DIR, 'fixtures.json'));
const MAP = { ma20: 'ma20', ma50: 'ma50', ma150: 'ma150', ma200: 'ma200', hi52: 'hi52', lo52: 'lo52', atr: 'atr', ema: 'ema' };

test('indicators: MAs, 52-week high/low, ATR(14) and the Phase 2 EMA match pandas', { skip: !have && 'no test build' }, async () => {
  const fx = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8'));
  const idx = JSON.parse(readFileSync(join(DIR, 'games', 'index.json'), 'utf8'));
  const key = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  const emaLen = (await unsealJSON(key, 'games/rules', readFileSync(join(DIR, 'games', 'rules.bin')))).params.phase2_ema;
  let checked = 0, worst = 0;
  for (const [g, stocks] of Object.entries(fx.indicators)) {
    const gm = await unsealJSON(key, `games/${g}`, readFileSync(join(DIR, 'games', g + '.bin')));
    const byT = new Map(gm.stocks.map(s => [s.t, s]));
    for (const [t, want] of Object.entries(stocks)) {
      const st = computeStock(byT.get(t), gm.tick, emaLen);
      for (const [fk, jk] of Object.entries(MAP)) {
        want[fk].forEach((w, i) => {
          const got = st[jk][i];
          if (w === null) { assert.ok(Number.isNaN(got), `${g} ${t} ${fk}[${i}] should be empty, got ${got}`); return; }
          const e = Math.abs(got - w) / Math.max(1, Math.abs(w));
          worst = Math.max(worst, e);
          assert.ok(e < 1e-6, `${g} ${t} ${fk}[${i}]: app ${got} vs pandas ${w}`);
          checked++;
        });
      }
    }
  }
  assert.ok(checked > 10000, `only ${checked} values compared`);
  console.log(`  ${checked} indicator values compared, worst relative error ${worst.toExponential(1)}`);
});

test('weekly candles use only days up to the current one', () => {
  const s = { w: { h: [], l: [], c: [] }, o: [10, 11, 12, 13, null], h: [11, 12, 14, 15, null], l: [9, 10, 11, 12, null],
              c: [10, 11, 13, 14, null], rv: [100, 200, null, 50, null], lk: [] };
  const st = computeStock(s, 1, 5);
  const wk = [0, 0, 1, 1, 1];
  const w = weeklyBars(st, wk, 2);
  assert.equal(w.length, 2);
  assert.deepEqual([w[0].o, w[0].h, w[0].l, w[0].c, w[0].rv], [10, 12, 9, 11, 1.5]);
  assert.deepEqual([w[1].o, w[1].h, w[1].l, w[1].c, w[1].i], [12, 14, 11, 13, 2]);   // partial week: day 3 not in it yet
  assert.ok(Number.isNaN(w[1].rv));
});
