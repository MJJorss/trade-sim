// Report card and journal numbers. No screen code, so it can be tested in Node.
// "you" is the saved book (engine state); "rv" is the decrypted reveal file, opened only after the game ends.
import { NOTES } from './rules.js';

// NAV per play day for you, v3's own book and the Midcap index (all from the same starting capital).
export function curves(game, state, rv) {
  const cap = game.rules.capital, L = game.lead, P = game.play, c = game.raw.index.c;
  const you = [], idx = [];
  let last = cap;
  for (let d = 0; d < P; d++) {
    const v = state.nav[L + d];
    if (v != null) last = v;
    you.push(last);
    idx.push(cap * c[L + d] / c[L]);
  }
  const v3 = [];
  last = cap;
  for (let d = 0; d < P; d++) {
    const v = rv.v3.nav[d];
    if (v != null) last = v;
    v3.push(last);
  }
  return { you, v3, idx };
}

// Drawdown below the running peak, in % (≤ 0), for each point.
export function drawdowns(curve) {
  let peak = -Infinity;
  return curve.map(v => {
    peak = Math.max(peak, v);
    return (v / peak - 1) * 100;
  });
}

export const maxDD = curve => Math.min(0, ...drawdowns(curve));
export const ret = (curve, cap) => (curve[curve.length - 1] / cap - 1) * 100;

// v3's trades in the game's own units: shares are worked out from the rupee value, so they match
// the game's scaled prices. A trade still open at the end is marked at the last close.
export function v3Trades(rv, game) {
  const end = game.lead + game.play - 1;
  return rv.v3.trades.filter(x => x.in != null).map(x => {
    const qty = x.value_in / x.entry, open = x.out == null;
    return { t: x.t, entryI: x.in, exitI: open ? end : x.out, entry: x.entry, exit: x.exit, qty,
             net: open ? (x.exit - x.entry) * qty : x.pnl, r: x.r, why: x.why, open };
  });
}

export function tradeStats(trades) {
  const n = trades.length, wins = trades.filter(t => t.net > 0).length;
  const rs = trades.map(t => t.r).filter(r => r != null && Number.isFinite(r));
  const sum = k => trades.reduce((a, t) => a + (t[k] || 0), 0);
  return { n, wins, winPct: n ? wins / n * 100 : NaN, avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : NaN,
           net: sum('net'), gross: sum('gross'), charges: sum('charges') };
}

export function breakCounts(breaks) {
  const out = {};
  for (const b of breaks) if (!NOTES.has(b.rule)) out[b.rule] = (out[b.rule] || 0) + 1;
  return out;
}

// Your trades next to v3's, grouped by stock, in order of the first entry by either.
export function matchTrades(yours, v3s) {
  const by = new Map();
  const add = (t, side, x) => {
    if (!by.has(t)) by.set(t, { t, first: Infinity, you: [], v3: [] });
    const g = by.get(t);
    g[side].push(x);
    g.first = Math.min(g.first, x.entryI);
  };
  yours.forEach(x => add(x.t, 'you', x));
  v3s.forEach(x => add(x.t, 'v3', x));
  const rows = [];
  for (const g of [...by.values()].sort((a, b) => a.first - b.first || (a.t < b.t ? -1 : 1))) {
    g.you.sort((a, b) => a.entryI - b.entryI);
    g.v3.sort((a, b) => a.entryI - b.entryI);
    const n = Math.max(g.you.length, g.v3.length);
    for (let k = 0; k < n; k++) rows.push({ t: g.t, k, you: g.you[k] || null, v3: g.v3[k] || null, both: g.you.length > 0 && g.v3.length > 0 });
  }
  return rows;
}

// The short result saved with a finished game. Numbers only: no names, no dates.
export function summarize(game, state, rv) {
  const cap = game.rules.capital, cv = curves(game, state, rv);
  const mine = state.trades, clean = mine.filter(t => !t.breaks.length), dirty = mine.filter(t => t.breaks.length);
  const all = tradeStats(mine), v3 = tradeStats(v3Trades(rv, game));
  return {
    v: 1, lead: game.lead, you: ret(cv.you, cap), v3: ret(cv.v3, cap), idx: ret(cv.idx, cap),
    ddYou: maxDD(cv.you), ddV3: maxDD(cv.v3), ddIdx: maxDD(cv.idx),
    trades: all.n, wins: all.wins, avgR: all.avgR, charges: all.charges,
    clean: clean.length, cleanR: tradeStats(clean).avgR, dirty: dirty.length, dirtyR: tradeStats(dirty).avgR,
    breaks: breakCounts(state.breaks), v3Trades: v3.n, v3Wins: v3.wins, v3R: v3.avgR,
  };
}

// All finished games together. `games` is the saved-games map; only finished games with a result count.
export function journal(games) {
  // keys: a game id (its current play) or `id-n` (past play n); plays of one game sit together, in order
  const order = k => [k.slice(0, 4), /-\d+$/.test(k) ? +k.slice(5) : Infinity];
  const done = Object.entries(games).filter(([, g]) => g.status === 'done' && g.result && g.book)
    .sort(([a], [b]) => { const [x, i] = order(a), [y, j] = order(b); return x < y ? -1 : x > y ? 1 : i - j; });
  const trades = done.flatMap(([, g]) => g.book.trades);
  const clean = trades.filter(t => !t.breaks.length), dirty = trades.filter(t => t.breaks.length);
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const breaks = {};
  for (const [, g] of done) for (const [k, n] of Object.entries(g.result.breaks)) breaks[k] = (breaks[k] || 0) + n;
  return {
    rows: done.map(([id, g]) => ({ id, ...g.result })),
    n: done.length,
    you: mean(done.map(([, g]) => g.result.you)), v3: mean(done.map(([, g]) => g.result.v3)), idx: mean(done.map(([, g]) => g.result.idx)),
    beatV3: done.filter(([, g]) => g.result.you > g.result.v3).length,
    all: tradeStats(trades), clean: tradeStats(clean), dirty: tradeStats(dirty), breaks,
  };
}

// Trade book CSV across finished games. `items`: [{ id, state, rv, lead }]. This is the one place real
// names leave the app, and only because you asked for the file.
export function tradebookCSV(items, breakLabel = r => r) {
  const head = ['game', 'period_start', 'period_end', 'game_ticker', 'symbol', 'name', 'entry_day', 'exit_day', 'qty',
                'entry_game', 'exit_game', 'entry_real', 'exit_real', 'gross_inr', 'charges_inr', 'net_inr', 'r', 'exit_reason', 'rule_breaks', 'play'];
  const lines = [head.join(',')];
  const day = (i, lead) => { const k = i - (lead - 1); return 'D' + (k > 0 ? '+' : k < 0 ? '-' : '') + Math.abs(k); };
  for (const { id, state, rv, lead, play } of items) {
    const by = new Map(rv.stocks.map(s => [s.t, s]));
    for (const t of state.trades) {
      const s = by.get(t.t) || { symbol: '', name: '', scale: NaN };
      lines.push([parseInt(id.slice(1), 10), rv.dates.start, rv.dates.end, t.t, s.symbol, s.name, day(t.entryI, lead), day(t.exitI, lead),
                  t.buyQty ?? t.qty, t.avg.toFixed(2), t.exit.toFixed(2), (t.avg / s.scale).toFixed(2), (t.exit / s.scale).toFixed(2),
                  t.gross.toFixed(2), t.charges.toFixed(2), t.net.toFixed(2), t.r == null ? '' : t.r.toFixed(2), t.why,
                  [...new Set(t.breaks)].map(breakLabel).join('; '), play ?? 1].map(csvCell).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
