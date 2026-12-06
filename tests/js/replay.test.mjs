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
import { stopPct, v3RiskQty } from '../../js/rules.js';

const DIR = process.env.TRADE_SIM_TESTDATA || '.cache/testdata';
const have = existsSync(join(DIR, 'fixtures.json'));

test('v3 replay: the engine reproduces v3\'s own NAV on every day of all 100 games', { skip: !have && 'no test build' }, async () => {
  const fx = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8'));
  const idx = JSON.parse(readFileSync(join(DIR, 'games', 'index.json'), 'utf8'));
  const key = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  const open = n => unsealJSON(key, n, readFileSync(join(DIR, n + '.bin')));
  const rules = await open('games/rules');
  let worst = 0, worstFlat = 0, days = 0, trades = 0, sized = 0, same = 0;
  const misses = [], miss = {};
  for (const id of idx.games) {
    const raw = await open('games/' + id), rv = await open('reveal/' + id);
    const g = new Game(id, raw, rules);
    const b = new Book(g, { ...newState(g, { model: 'none' }), noCashCheck: true });
    const scale = Object.fromEntries(rv.stocks.map(s => [s.t, s.scale]));
    let costs = 0;
    const offList = new Set();                        // open positions bought off the list (v3's stop unknown)
    for (let d = 0; d < g.play; d++) {
      const i = g.lead + d, ev = [];
      if (d > 0) b.advance();
      const exit = tr => {
        b.fillSell(tr.t, b.s.pos[tr.t].qty, i, tr.exit, 'Replay', ev);
        costs += (tr.exit - tr.entry) / scale[tr.t] * tr.shares_real - tr.pnl;
        b.s.trades.at(-1).net = tr.pnl;               // v3's own result, so the size base is v3's to the paisa
        trades++;
      };
      rv.v3.trades.filter(x => x.out === i && x.in < i).forEach(exit);
      // v3 sizes the day's buys in list order (heat room shrinks as it goes); off-list buys last
      const rank = new Map(g.list(d).map((x, k) => [x.t, k]));
      const buys = rv.v3.trades.filter(x => x.in === i).sort((a, c) => (rank.get(a.t) ?? 1e9) - (rank.get(c.t) ?? 1e9));
      for (const tr of buys) {
        // the game's own sizing (size level, heat cap) against the shares v3 bought
        const stop = tr.entry * (1 - stopPct(g, tr.t, i) / 100), want = tr.shares_real / scale[tr.t];
        const lv = b.level(), got = v3RiskQty(lv, b.heat(), tr.entry, stop);
        sized++;
        // in real shares: v3 rounds down whole real shares, the game whole game shares
        if (Math.abs(got * scale[tr.t] - tr.shares_real) <= Math.max(1 + scale[tr.t], tr.shares_real * 0.02)) same++;
        else {
          // why not: v3's stop unknown (bought off the list), a flat stretch where v3's size step
          // turns on a paisa of float noise in its capital, or something else
          const z = rules.params.sizing, bases = [...b.s.rk.snaps.slice(-z.ma_days).map(x => x[0]), lv.base];
          const why = !g.list(d).some(x => x.t === tr.t) ? 'off list'
            : Math.max(...bases) - Math.min(...bases) < 0.05 ? 'flat'
              : Object.keys(b.s.pos).some(t => offList.has(t)) ? 'heat from an off-list buy' : 'other';
          miss[why] = (miss[why] || 0) + 1;
          if (why === 'other' && misses.length < 12) misses.push(`${id} d${d + 1} ${tr.t} game ${got} v3 ${want.toFixed(1)} (${lv.mult})`);
        }
        const o = { id: 0, t: tr.t, side: 'buy', type: 'close', qty: want, stop: 1e-4, ref: tr.entry, block: 0 };
        assert.ok(b.fillBuy(o, i, tr.entry, i, ev), `${id} day ${d + 1}: ${tr.t} did not fill`);
        b.s.pos[tr.t].stop0 = stop;                   // v3's own first stop, so heat is v3's
        if (!g.list(d).some(x => x.t === tr.t)) offList.add(tr.t); else offList.delete(tr.t);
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
  console.log(`  size: the game's v3 quantity within 2% of v3's own on ${same} of ${sized} entries; others ${JSON.stringify(miss)}` +
              (misses.length ? `; first misses:\n    ${misses.join('\n    ')}` : ''));
  // Unexplained misses must stay rare. Flat stretches turn on float noise in v3's own capital, which the
  // reveal files round away; off-list buys have no list stop, so v3's own stop distance is unknown.
  assert.ok(same >= sized * 0.95, `v3 quantity matched on only ${same} of ${sized} entries`);
  assert.ok((miss.other || 0) <= sized * 0.01, `${miss.other} unexplained quantity misses`);
});
