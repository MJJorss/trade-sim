// Stage C: report card numbers, the journal, the trade-book CSV and backups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { synth, bar } from './synth.mjs';
import { Book, newState } from '../../js/engine.js';
import { BREAK } from '../../js/rules.js';
import { curves, drawdowns, maxDD, v3Trades, tradeStats, matchTrades, summarize, journal, tradebookCSV, csvCell } from '../../js/report.js';
import { makeStore } from '../../js/store.js';
import { deriveKey, unsealJSON } from '../../js/crypto.js';
import { Game } from '../../js/game.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test('drawdowns follow the running peak', () => {
  assert.deepEqual(drawdowns([100, 110, 99, 121, 110]).map(x => Math.round(x * 100) / 100), [0, 0, -10, 0, -9.09]);
  near(maxDD([100, 110, 99, 121, 110]), -10);
  near(maxDD([100, 101, 102]), 0);
});

// A two-stock game: you trade A twice (one clean win, one rule-break loss); v3 trades A and B.
function scripted() {
  const B = (n, f) => Array.from({ length: n }, (_, k) => f(k));
  const g = synth({
    stocks: {
      A: { sector: 'S1', bars: [bar(100, 101, 99, 100), bar(100, 101, 99, 100), bar(100, 101, 99, 100), bar(110, 111, 109, 110),
        bar(110, 111, 109, 110), bar(110, 111, 109, 110), bar(100, 101, 99, 100), bar(100, 101, 99, 100)] },
      B: { sector: 'S2', bars: B(8, () => bar(50, 51, 49, 50)) },
    },
    lists: B(6, () => ['A', 'B']),
    hold: [1, 1, 1, 1, 1, 1, 1, 1],
  });
  g.raw.index.c = [1000, 1000, 1000, 1010, 1020, 990, 980, 1050];
  const b = new Book(g, newState(g, { model: 'none' }));
  b.place({ t: 'A', side: 'buy', type: 'close', qty: 1000, stop: 92 });          // shown 2 at 100: clean
  b.advance();                                                                    // shown 3: 110
  b.place({ t: 'A', side: 'sell', type: 'close', qty: 1000 });                    // +10,000
  b.advance();                                                                    // shown 4
  b.place({ t: 'A', side: 'buy', type: 'close', qty: 2000, stop: 104.5 });        // risk 11,000 > 1% of ~1.01M: size break
  b.advance(); b.advance();                                                       // shown 6: 100, stop 104.5 hit at the open
  b.advance();
  b.finish();
  const rv = {
    dates: { start: '2019-03-01', end: '2019-03-11' },
    stocks: [{ t: 'A', symbol: 'ACME', name: 'Acme, "Widgets" Ltd', scale: 2 }, { t: 'B', symbol: 'BETA', name: 'Beta Ltd', scale: 0.5 }],
    v3: {
      nav: [1000000, 1010000, 1012000, 1012000, 1008000, 1008000],
      trades: [
        { t: 'A', in: 2, out: 3, entry: 100, exit: 110, shares_real: 2000, value_in: 100000, pnl: 9900, r: 1.2, why: 'Close < EMA' },
        { t: 'B', in: 4, out: null, entry: 50, exit: 48, shares_real: 500, value_in: 50000, pnl: null, r: null, why: 'Open at end' },
      ],
    },
  };
  return { g, b, rv };
}

test('curves, returns and drawdowns for you, v3 and the index', () => {
  const { g, b, rv } = scripted();
  const cv = curves(g, b.s, rv);
  assert.equal(cv.you.length, g.play);
  near(cv.you[0], 1000000);
  near(cv.you[1], 1010000);                         // sold A at 110
  near(cv.you[3], 1010000);                         // holding 2,000 A at 110
  near(cv.you[4], 990000);                          // opened at 100, below the 104.5 stop: sold at 100
  assert.deepEqual(cv.idx.map(Math.round), [1000000, 1010000, 1020000, 990000, 980000, 1050000]);
  assert.deepEqual(cv.v3, rv.v3.nav);
  const r = summarize(g, b.s, rv);
  near(r.you, (cv.you[5] / 1e6 - 1) * 100);
  near(r.v3, 0.8);
  near(r.idx, 5);
  near(r.ddV3, (1008000 / 1012000 - 1) * 100);
  assert.equal(r.trades, 2);
  assert.equal(r.clean, 1);
  assert.equal(r.dirty, 1);
  assert.deepEqual(r.breaks, { size: 1 });
  assert.equal(r.v3Trades, 2);
});

test('the stopped trade: gap below the stop fills at the open', () => {
  const { b } = scripted();
  const t = b.s.trades[1];
  assert.equal(t.why, 'Stop');
  assert.equal(t.exit, 100);
  near(t.net, -20000);
});

test('v3 trades in game units: shares from the rupee value; open trades marked at the last close', () => {
  const { g, rv } = scripted();
  const v = v3Trades(rv, g);
  near(v[0].qty, 1000);                          // ₹1,00,000 at 100
  near(v[0].net, 9900);
  assert.equal(v[1].open, true);
  near(v[1].qty, 1000);
  near(v[1].net, -2000);
  assert.equal(v[1].exitI, g.lead + g.play - 1);
  const s = tradeStats(v);
  assert.equal(s.wins, 1);
  near(s.avgR, 1.2);                              // the open trade has no R
});

test('trades matched by stock, in order of first entry', () => {
  const { g, b, rv } = scripted();
  const rows = matchTrades(b.s.trades, v3Trades(rv, g));
  assert.deepEqual(rows.map(r => [r.t, r.k, !!r.you, !!r.v3, r.both]),
    [['A', 0, true, true, true], ['A', 1, true, false, true], ['B', 0, false, true, false]]);
});

test('the result saved with a game holds numbers only: no names, symbols or dates', () => {
  const { g, b, rv } = scripted();
  const r = summarize(g, b.s, rv);
  for (const [k, v] of Object.entries(r)) {
    if (k === 'breaks') { for (const [rule, n] of Object.entries(v)) { assert.ok(BREAK[rule]); assert.equal(typeof n, 'number'); } }
    else assert.ok(v === null || typeof v === 'number', `${k} is ${typeof v}`);
  }
  const txt = JSON.stringify(r);
  for (const s of ['ACME', 'Acme', 'BETA', '2019']) assert.ok(!txt.includes(s), s);
});

test('journal adds up finished games only', () => {
  const { g, b, rv } = scripted();
  const r = summarize(g, b.s, rv);
  const games = {
    g001: { status: 'done', book: b.s, result: r },
    g002: { status: 'done', book: b.s, result: { ...r, you: r.you + 10, v3: 0 } },
    g003: { status: 'play', book: b.s },
  };
  const j = journal(games);
  assert.equal(j.n, 2);
  near(j.you, r.you + 5);
  assert.equal(j.beatV3, 1);
  assert.equal(j.all.n, 4);
  assert.equal(j.clean.n, 2);
  assert.equal(j.dirty.n, 2);
  assert.deepEqual(j.breaks, { size: 2 });
  assert.deepEqual(j.rows.map(x => x.id), ['g001', 'g002']);
});

test('trade-book CSV: real prices, day labels, quoting', () => {
  const { g, b, rv } = scripted();
  const csv = tradebookCSV([{ id: 'g007', lead: g.lead, state: b.s, rv }], k => BREAK[k]);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '7,2019-03-01,2019-03-11,A,ACME,"Acme, ""Widgets"" Ltd",D+1,D+2,1000,100.00,110.00,50.00,55.00,10000.00,0.00,10000.00,' +
                         `${b.s.trades[0].r.toFixed(2)},Sell at close,,1`);
  assert.ok(tradebookCSV([{ id: 'g007', play: 3, lead: g.lead, state: b.s, rv }]).trimEnd().endsWith(',3'));
  assert.ok(lines[2].endsWith(`,Stop,${BREAK.size},1`));
  assert.equal(csvCell('a\nb'), '"a\nb"');
});

test('backup: export, check and restore; bad files are refused and change nothing', () => {
  const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
  const a = makeStore(mem()), b = makeStore(mem());
  a.setGame('g001', { status: 'done', day: 119 });
  a.setGame('g002', { status: 'play', day: 7 });
  a.setSetting('model', 'flat');
  a.setFlag('seenHelp');
  const file = a.backup(new Date('2026-12-05T10:00:00Z'));
  b.setGame('g050', { status: 'play', day: 1 });
  for (const bad of ['not json', '{"app":"other","v":1,"data":{}}', '{"app":"trade-sim","v":2,"data":{}}',
                     '{"app":"trade-sim","v":1,"data":{"games":{"x1":{}}}}']) {
    assert.equal(b.restore(bad).ok, false, bad);
  }
  assert.deepEqual(Object.keys(b.all().games), ['g050']);
  const c = b.restore(file);
  assert.equal(c.ok, true);
  assert.equal(c.games, 2);
  assert.equal(c.done, 1);
  assert.deepEqual(b.all(), a.all());
  assert.equal(b.settings().model, 'flat');
  assert.equal(makeStore(mem()).settings().model, 'itemised');
});

test('play again: a finished game goes to the history, starts fresh, and the journal keeps every play', () => {
  const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
  const { g, b, rv } = scripted();
  const r = summarize(g, b.s, rv);
  const s = makeStore(mem());
  s.setGame('g002', { status: 'play', day: 5, book: b.s });
  assert.equal(s.playAgain('g002'), false);                     // only a finished game
  s.setGame('g002', { status: 'done', day: 119, book: b.s, result: r });
  assert.equal(s.playAgain('g002', new Date('2026-12-06T10:00:00Z')), true);
  assert.equal(s.game('g002'), null);
  assert.equal(s.pastPlays('g002'), 1);
  assert.equal(s.played('g002-1').play, 1);
  assert.equal(s.played('g002-1').result.you, r.you);
  // second play finished, then a third started: the journal holds plays 1 and 2, in order
  s.setGame('g002', { status: 'done', day: 119, book: b.s, result: { ...r, you: r.you + 1 } });
  s.playAgain('g002');
  s.setGame('g002', { status: 'done', day: 119, book: b.s, result: { ...r, you: r.you + 2 } });
  s.setGame('g001', { status: 'done', day: 119, book: b.s, result: r });
  const j = journal(s.finished());
  assert.deepEqual(j.rows.map(x => x.id), ['g001', 'g002-1', 'g002-2', 'g002']);
  assert.equal(j.n, 4);
  // the history survives a backup and restore
  const t = makeStore(mem());
  assert.equal(t.restore(s.backup()).past, 2);
  assert.equal(t.pastPlays('g002'), 2);
  assert.equal(t.restore('{"app":"trade-sim","v":1,"data":{"games":{},"history":{"g002":{}}}}').ok, false);
});

const DIR = process.env.TRADE_SIM_TESTDATA || '.cache/testdata';
const have = existsSync(join(DIR, 'fixtures.json'));

test('real games: v3 trade P&L adds up to v3\'s own return, and results carry no reveal text', { skip: !have && 'no test build' }, async () => {
  const fx = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8'));
  const idx = JSON.parse(readFileSync(join(DIR, 'games', 'index.json'), 'utf8'));
  const key = await deriveKey(fx.pass, idx.kdf.salt, idx.kdf.rounds);
  const open = n => unsealJSON(key, n, readFileSync(join(DIR, n + '.bin')));
  const rules = await open('games/rules');
  let worst = 0;
  for (const id of idx.games) {
    const g = new Game(id, await open('games/' + id), rules), rv = await open('reveal/' + id);
    const b = new Book(g, newState(g));
    while (b.s.i < g.n - 1) b.advance();
    b.finish();
    const r = summarize(g, b.s, rv);
    near(r.you, 0);                                               // no trades: flat
    const sum = v3Trades(rv, g).reduce((a, t) => a + t.net, 0);
    const gap = Math.abs(sum / rules.params.capital * 100 - r.v3);
    worst = Math.max(worst, gap);
    assert.ok(gap < 0.15, `${id}: v3 trades add to ${(sum / 1e4 / 1.35).toFixed(2)}% against NAV ${r.v3.toFixed(2)}%`);
    const txt = JSON.stringify(r);
    for (const s of rv.stocks.slice(0, 40)) assert.ok(!txt.includes(s.name), id);
    assert.ok(!txt.includes(rv.dates.start.slice(0, 4) + '-'), id);
  }
  console.log(`  100 games: v3 trade P&L matches v3's return within ${worst.toFixed(3)} points (open trades' entry costs)`);
});
