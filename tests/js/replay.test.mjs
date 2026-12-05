// v3 replay: v3's own trades (from the reveal files) go through the game's engine with the same
// entries, exits and share counts. The engine's NAV must follow v3's own NAV day by day.
// Charges are off in the engine; v3's cost per trade (gross minus its net P&L) is taken off at the
// exit instead, so the only gap left is v3's entry cost on trades still open (about 0.1% of a position).
// v3's research book does not check cash at entry (it can briefly be over 100% invested), so this
// test turns the engine's cash check off; the game itself keeps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { deriveKey, unsealJSON } from '../../js/crypto.js';
import { Game } from '../../js/game.js';
import { Book, newState } from '../../js/engine.js';

const DIR = process.env.TRADE_SIM_TESTDATA || '.cache/testdata';
const have = existsSync(join(DIR, 'fixtures.json'));

test('v3 replay: the engine reproduces v3\'s own NAV on every day of all 100 games', { skip: !have && 'no test build' }, async () => {
  const fx = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8'));
  const idx = JSON.parse(readFileSync(join(DIR, 'games', 'index.json'), 'utf8'));
  const key = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  const open = n => unsealJSON(key, n, readFileSync(join(DIR, n + '.bin')));
  const rules = await open('games/rules');
  let worst = 0, worstFlat = 0, days = 0, trades = 0;
  for (const id of idx.games) {
    const raw = await open('games/' + id), rv = await open('reveal/' + id);
    const g = new Game(id, raw, rules);
    const b = new Book(g, { ...newState(g, { model: 'none' }), noCashCheck: true });
    const scale = Object.fromEntries(rv.stocks.map(s => [s.t, s.scale]));
    let costs = 0;
    for (let d = 0; d < g.play; d++) {
      const i = g.lead + d, ev = [];
      if (d > 0) b.advance();
      const exit = tr => {
        b.fillSell(tr.t, b.s.pos[tr.t].qty, i, tr.exit, 'Replay', ev);
        costs += (tr.exit - tr.entry) / scale[tr.t] * tr.shares_real - tr.pnl;
        trades++;
      };
      rv.v3.trades.filter(x => x.out === i && x.in < i).forEach(exit);
      for (const tr of rv.v3.trades.filter(x => x.in === i)) {
        const o = { id: 0, t: tr.t, side: 'buy', type: 'close', qty: tr.shares_real / scale[tr.t], stop: 1e-4, ref: tr.entry, block: 0 };
        assert.ok(b.fillBuy(o, i, tr.entry, i, ev), `${id} day ${d + 1}: ${tr.t} did not fill`);
      }
      rv.v3.trades.filter(x => x.out === i && x.in === i).forEach(exit);   // bought and gone the same day
      const gap = Math.abs((b.nav(i) - costs) / rv.v3.nav[d] - 1) * 100;
      const flat = !rv.v3.trades.some(x => x.in <= i && (x.out == null || x.out > i));
      worst = Math.max(worst, gap);
      if (flat) worstFlat = Math.max(worstFlat, gap);
      assert.ok(gap < 0.2, `${id} day ${d + 1}: NAV gap ${gap.toFixed(3)}%`);
      if (flat) assert.ok(gap < 0.01, `${id} day ${d + 1}: NAV gap ${gap.toFixed(4)}% with nothing open`);
      days++;
    }
  }
  console.log(`  ${trades} v3 trades over ${days} game days; worst NAV gap ${worst.toFixed(3)}% (open entry costs), ` +
              `${worstFlat.toFixed(4)}% on days with nothing open`);
});
