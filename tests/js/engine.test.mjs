// Engine tests: every row of the fill table, the same-bar rules, broker checks, charges to the
// paisa and the rule-break log. Uses a made-up game (synth.mjs), so it needs no game files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Book, charges } from '../../js/engine.js';
import { synth, flat, bar } from './synth.mjs';

// shown days 0-1 history; play day 1 = shown day 2 (the book starts at its close)
const one = (bars, extra = {}) => synth({ stocks: { AAA: { bars: [flat(100), flat(100), bar(100, 101, 99, 100), ...bars] } }, lists: [['AAA']], ...extra });
const buy = (b, o) => b.place({ t: 'AAA', side: 'buy', qty: 100, stop: 90, ...o });
const sells = b => b.s.fills.filter(f => f.side === 'sell');

test('fill table: market buy fills at the next open', () => {
  const b = new Book(one([bar(101, 103, 99, 102)]));
  assert.equal(buy(b, { type: 'market' }).order.status, 'open');
  b.advance();
  assert.equal(b.s.fills[0].px, 101);
});

test('fill table: limit buy fills at the limit, or at the open if it opens below', () => {
  let b = new Book(one([bar(98, 99, 94, 96)]));
  buy(b, { type: 'limit', limit: 95 }); b.advance();
  assert.equal(b.s.fills[0].px, 95);
  b = new Book(one([bar(93, 99, 92, 96)]));
  buy(b, { type: 'limit', limit: 95 }); b.advance();
  assert.equal(b.s.fills[0].px, 93);
  b = new Book(one([bar(98, 99, 96, 97)]));
  const r = buy(b, { type: 'limit', limit: 95 }); b.advance();
  assert.equal(b.s.fills.length, 0);
  assert.equal(r.order.status, 'open', 'GTC limit stays open');
});

test('fill table: SL-M buy fills at the trigger, or at a gap-up open', () => {
  let b = new Book(one([bar(103, 106, 102, 105)]));
  buy(b, { type: 'slm', trigger: 105 }); b.advance();
  assert.equal(b.s.fills[0].px, 105);
  b = new Book(one([bar(107, 108, 106, 107)]));
  buy(b, { type: 'slm', trigger: 105 }); b.advance();
  assert.equal(b.s.fills[0].px, 107);
  b = new Book(one([flat(100)]));
  assert.equal(buy(b, { type: 'slm', trigger: 99 }).order.status, 'rejected', 'trigger must be above the last price');
});

test('fill table: stop fills at the stop, or at a gap-down open', () => {
  let b = new Book(one([bar(99, 100, 89, 92)]));
  buy(b, { type: 'close' }); b.advance();
  assert.deepEqual(sells(b).map(f => [f.px, f.why]), [[90, 'Stop']]);
  b = new Book(one([bar(85, 87, 84, 86)]));
  buy(b, { type: 'close' }); b.advance();
  assert.equal(sells(b)[0].px, 85);
});

test('fill table: target fills at the target, or at a gap-up open', () => {
  let b = new Book(one([bar(110, 121, 109, 118)]));
  buy(b, { type: 'close', target: 120 }); b.advance();
  assert.deepEqual(sells(b).map(f => [f.px, f.why]), [[120, 'Target']]);
  b = new Book(one([bar(125, 126, 124, 125)]));
  buy(b, { type: 'close', target: 120 }); b.advance();
  assert.equal(sells(b)[0].px, 125);
});

test('same bar: entry and stop both reached → stopped out on that bar', () => {
  const b = new Book(one([bar(100, 101, 88, 95)]));
  buy(b, { type: 'market' }); b.advance();
  assert.deepEqual(b.s.fills.map(f => [f.side, f.px]), [['buy', 100], ['sell', 90]]);
  assert.equal(b.s.trades[0].why, 'Stop');
});

test('same bar: stop and target both reached → the stop wins', () => {
  const b = new Book(one([bar(100, 125, 85, 110)]));
  buy(b, { type: 'close', target: 120 }); b.advance();
  assert.deepEqual(sells(b).map(f => [f.px, f.why]), [[90, 'Stop']]);
});

test('locked bar fills nothing; the stop waits for the next bar', () => {
  const b = new Book(one([flat(80), bar(78, 79, 77, 78)]));
  buy(b, { type: 'close' });
  b.advance();
  assert.equal(sells(b).length, 0, 'locked at the circuit');
  b.advance();
  assert.equal(sells(b)[0].px, 78);
  const c = new Book(one([flat(100)]));
  c.advance();
  assert.equal(buy(c, { type: 'close' }).order.status, 'rejected', 'no buy at a locked close');
});

test('a buy that would fill at or below its stop is cancelled', () => {
  const b = new Book(one([bar(89, 92, 88, 91)]));
  const r = buy(b, { type: 'market' }); b.advance();
  assert.equal(r.order.status, 'cancelled');
  assert.match(r.order.reason, /at or below its stop/);
  assert.equal(b.s.fills.length, 0);
});

test('broker checks: short cash rejects, a buy needs a stop, sells need shares, day orders expire', () => {
  const b = new Book(one([bar(101, 102, 99, 100), flat(100)]));
  assert.equal(buy(b, { type: 'close', qty: 10000 }).order.status, 'rejected', 'Rs 10 L of stock + charges > cash');
  assert.match(b.s.orders.at(-1).reason, /Not enough cash/);
  assert.equal(buy(b, { type: 'close', stop: null }).order.status, 'rejected');
  assert.equal(buy(b, { type: 'close', stop: 101 }).order.status, 'rejected', 'stop above entry');
  assert.equal(b.place({ t: 'AAA', side: 'sell', type: 'close', qty: 1 }).order.status, 'rejected');
  const r = buy(b, { type: 'limit', limit: 95, valid: 'day' });
  b.advance();
  assert.equal(r.order.status, 'cancelled');
  assert.equal(r.order.reason, 'Day order expired');
  const m = buy(b, { type: 'market', qty: 9900 });
  assert.equal(m.order.status, 'rejected', 'market orders block LTP + 2%: 9,900 × 102 > cash');
  assert.equal(buy(b, { type: 'limit', limit: 100, qty: 9900 }).order.status, 'open', 'the same size as a limit at 100 fits');
});

test('charges: itemised delivery round trip matches a hand calculation to the paisa', () => {
  // buy Rs 1,00,000: STT 100 + NSE 3.07 + SEBI 0.10 + IPFT 0.00 + stamp 15.00 + GST 18% of 3.17 = 0.57 → 118.74
  assert.equal(charges('buy', 100000).total, 118.74);
  // sell Rs 1,10,000: STT 110 + NSE 3.38 + SEBI 0.11 + GST 0.63 + DP 15.34 → 129.46
  assert.equal(charges('sell', 110000, 'itemised', true).total, 129.46);
  assert.equal(charges('sell', 110000, 'itemised', false).total, 114.12, 'DP once per stock per sell day');
  assert.equal(charges('buy', 100000, 'flat').total, 100);
  const b = new Book(one([flat(105), flat(110)].map(x => [x[0], x[1] + 1, x[2] - 1, x[3]])));
  buy(b, { type: 'close', qty: 1000, stop: 99 });           // Rs 1,00,000 at 100
  b.advance(); b.advance();
  b.place({ t: 'AAA', side: 'sell', type: 'close', qty: 1000 });  // Rs 1,10,000 at 110
  assert.equal(b.s.cash, 1009751.80);
  const tr = b.s.trades[0];
  assert.deepEqual([tr.gross, tr.charges, tr.net], [10000, 248.20, 9751.80]);
  // two sells of one stock on one day pay the DP charge once
  const c = new Book(one([bar(105, 106, 104, 105)]));
  buy(c, { type: 'close', qty: 1000, stop: 99 });
  c.advance();
  c.place({ t: 'AAA', side: 'sell', type: 'close', qty: 400 });
  c.place({ t: 'AAA', side: 'sell', type: 'close', qty: 600 });
  assert.deepEqual(sells(c).map(f => f.lines.dp), [15.34, 0]);
});

test('NAV, heat and v3 sizing', () => {
  const b = new Book(one([flat(100)]));
  const sg = b.suggest('AAA');                       // list stop 8% → stop 92; 1% of 10 L / 8 = 1,250 shares
  assert.deepEqual([sg.stop, sg.qty], [92, 1250]);
  buy(b, { type: 'close', qty: 1250, stop: 92 });
  assert.equal(b.heat(), 10000);
  assert.equal(b.nav(), 1000000 - charges('buy', 125000).total);
});

test('rule breaks: one of each, plus a clean trade', () => {
  const B = (n, f) => Array.from({ length: n }, (_, k) => f(k));
  // shown days 0..11; play days start at shown 2. Gate closed on shown 3; new buys off on shown 4.
  const g = synth({
    stocks: {
      CLN: { sector: 'S1', bars: B(12, () => flat(100)).map((x, k) => (k < 2 ? x : bar(100, 101, 99, 100))) },
      GAT: { sector: 'S2', bars: B(12, () => bar(100, 101, 99, 100)) },
      OFF: { sector: 'S3', bars: B(12, () => bar(100, 101, 99, 100)) },
      SZ1: { sector: 'S4', bars: B(12, () => bar(100, 101, 99, 100)) },
      SZ2: { sector: 'S4', bars: B(12, () => bar(100, 101, 99, 100)) },
      // runs up 20% (Phase 2), then closes under its 3-day EMA on shown day 9
      RUN: { sector: 'S5', bars: [flat(100), flat(100), bar(100, 101, 99, 100), bar(100, 101, 99, 100), bar(100, 101, 99, 100),
        bar(100, 101, 99, 100), bar(108, 115, 107, 114), bar(114, 121, 113, 120), bar(120, 122, 119, 121), bar(112, 113, 104, 105),
        bar(105, 106, 104, 105), bar(105, 106, 104, 105)] },
    },
    lists: B(10, () => ['CLN', 'GAT', 'SZ1', 'SZ2', 'RUN']),
    hold: [1, 1, 1, 0, 1], buys: [1, 1, 1, 1, 0],
  });
  const b = new Book(g);
  const rules = () => b.s.breaks.map(x => x.rule);
  // shown 2: a clean buy, sold later
  b.place({ t: 'CLN', side: 'buy', type: 'close', qty: 1000, stop: 92 });
  assert.deepEqual(rules(), []);
  b.advance();                                              // → shown 3, gate closed
  b.place({ t: 'GAT', side: 'buy', type: 'close', qty: 100, stop: 92 });
  assert.ok(rules().includes('gate_buy'));
  b.place({ t: 'CLN', side: 'sell', type: 'close', qty: 1000 });   // v3 sells at the gate close: CLN stays clean
  b.advance();                                              // bought on the closed day: gate_buy only, not held_gate too; new buys off on shown 4
  assert.ok(!rules().includes('held_gate'));
  b.place({ t: 'OFF', side: 'buy', type: 'close', qty: 100, stop: 92 });
  assert.ok(rules().includes('buys_off'));
  assert.ok(rules().includes('off_list'));
  b.place({ t: 'GAT', side: 'sell', type: 'close', qty: 100 });
  b.place({ t: 'OFF', side: 'sell', type: 'close', qty: 100 });
  b.advance();                                              // shown 5
  b.place({ t: 'SZ1', side: 'buy', type: 'close', qty: 2000, stop: 92 });   // risk 16,000 = 1.6% > 1%
  assert.ok(rules().includes('size'));
  b.place({ t: 'SZ1', side: 'buy', type: 'close', qty: 10, stop: 92 });
  assert.ok(rules().includes('added'));
  b.place({ t: 'SZ2', side: 'buy', type: 'close', qty: 10, stop: 92 });     // same sector as SZ1
  assert.ok(rules().includes('sector'));
  b.place({ t: 'RUN', side: 'buy', type: 'close', qty: 10, stop: 92 });     // third position, 2 slots
  assert.ok(rules().includes('slots'));
  b.setStop('SZ2', 85);
  assert.ok(rules().includes('stop_widened'));
  b.setStop('SZ2', null);
  assert.ok(rules().includes('stop_removed'));
  for (let k = 0; k < 4; k++) b.advance();                  // → shown 9: RUN in Phase 2, closes below its EMA
  assert.equal(b.s.pos.RUN.phase, 2);
  assert.deepEqual(b.prompts().map(p => p.k + ':' + p.t), ['p2:RUN']);
  b.advance();
  assert.ok(rules().includes('missed_p2'));
  b.finish();
  const tr = Object.fromEntries(b.s.trades.map(x => [x.t, x]));
  assert.deepEqual(tr.CLN.breaks, [], 'the clean trade has no breaks');
  assert.deepEqual(tr.GAT.breaks, ['gate_buy']);
  assert.ok(tr.RUN.breaks.includes('slots') && tr.RUN.breaks.includes('missed_p2'));
  assert.equal(tr.RUN.why, 'Time exit');
  const all = new Set(rules());
  for (const k of ['gate_buy', 'buys_off', 'off_list', 'size', 'stop_widened', 'stop_removed', 'added', 'slots', 'sector', 'missed_p2']) {
    assert.ok(all.has(k), `missing ${k}`);
  }
});

test('held_gate once per closed stretch, missed_p2 once per position', () => {
  // shown 0..13, play from shown 2. Gate closed on shown 4-5 and 8. RUN goes to Phase 2 on shown 3
  // and closes below its 3-day EMA on shown 10, 11 and 12.
  const bars = [flat(100), flat(100), bar(100, 101, 99, 100), bar(101, 125, 100, 124), bar(124, 126, 123, 125),
    bar(125, 127, 124, 126), bar(126, 128, 125, 127), bar(127, 129, 126, 128), bar(128, 130, 127, 129),
    bar(129, 130, 128, 129), bar(120, 121, 110, 111), bar(111, 112, 105, 106), bar(106, 107, 101, 102), bar(102, 103, 101, 102)];
  const g = synth({ stocks: { RUN: { sector: 'S5', bars } }, lists: Array.from({ length: 12 }, () => ['RUN']),
                    hold: [1, 1, 1, 1, 0, 0, 1, 1, 0] });
  const b = new Book(g);
  b.place({ t: 'RUN', side: 'buy', type: 'close', qty: 10, stop: 92 });
  while (b.s.i < g.n - 1) b.advance();
  const got = b.s.breaks.filter(x => x.rule !== 'gap_risk').map(x => x.rule + '@' + x.i);
  assert.deepEqual(got, ['held_gate@4', 'held_gate@8', 'missed_p2@10']);
});

test('gap risk is a note, not a break', () => {
  const b = new Book(one([bar(104, 105, 103, 104)]));
  // placed at LTP 100 with stop 90: 1,000 shares = 1% risk; fills at 104 → 1.4% real risk
  buy(b, { type: 'market', qty: 1000 });
  b.advance();
  assert.deepEqual(b.s.breaks.map(x => x.rule), ['gap_risk']);
  b.finish();
  assert.deepEqual(b.s.trades[0].breaks, []);
});

test('state is plain JSON: a saved book carries on identically', () => {
  const g = one([bar(101, 103, 99, 102), bar(102, 104, 95, 96), flat(96)]);
  const a = new Book(g);
  buy(a, { type: 'market' });
  a.advance();
  const saved = JSON.parse(JSON.stringify(a.s));
  const b = new Book(g, saved);
  a.advance(); b.advance();
  assert.deepEqual(b.s, a.s);
});
