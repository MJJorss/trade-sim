// A tiny made-up game for engine tests. Prices are in rupees here and converted to ticks.
// The rules below are test values, not any real system's.
import { Game } from '../../js/game.js';

export const RULES = {
  params: { capital: 1000000, slots: 2, risk_pct: 1, heat_cap_pct: 5, sector_cap: 1, stop_atr_mult: 2,
            stop_floor_pct: 5, stop_cap_pct: 20, phase2_unlock_pct: 10, phase2_ema: 3, gate_ma_days: 21 },
  sections: [],
};
const TICK = 0.05;
const tk = v => (v == null ? null : Math.round(v / TICK));

// stocks: { T: { sector, bars: [[o,h,l,c] | null, ...] } } one entry per shown day
// lists: per play day, tickers on the list. hold/buys: per shown day (1/0), default 1.
export function synth({ lead = 2, stocks, lists = [], hold = [], buys = [] }) {
  const n = Object.values(stocks)[0].bars.length;
  const play = n - lead;
  const raw = {
    id: 'g999', lead, play, warm: 5, capital: RULES.params.capital, tick: TICK,
    wk: Array.from({ length: n }, (_, i) => Math.floor(i / 5)),
    index: { c: Array(n).fill(1000), ma21: Array(n).fill(990),
             hold: Array.from({ length: n }, (_, i) => hold[i] ?? 1), si: Array(n).fill(1),
             buys: Array.from({ length: n }, (_, i) => buys[i] ?? 1) },
    nifty: Array(n).fill(1000),
    stocks: Object.entries(stocks).map(([t, s]) => {
      const first = s.bars.find(b => b) || [100, 100, 100, 100];
      return {
        t, sector: s.sector || 'Tests', size: 'Smallcap',
        w: { h: Array(5).fill(tk(first[3])), l: Array(5).fill(tk(first[3])), c: Array(5).fill(tk(first[3])) },
        o: s.bars.map(b => tk(b && b[0])), h: s.bars.map(b => tk(b && b[1])),
        l: s.bars.map(b => tk(b && b[2])), c: s.bars.map(b => tk(b && b[3])),
        rv: s.bars.map(b => (b ? 100 : null)),
        lk: s.bars.map((b, i) => (b && b[0] === b[1] && b[1] === b[2] && b[2] === b[3] ? i : -1)).filter(i => i >= 0),
      };
    }),
    lists: Array.from({ length: play }, (_, d) => (lists[d] || []).map((t, k) => ({ t, r: k + 1, tier: 'H', rs: 10, rs20: 5, rs60: 12, sp: 8 }))),
    n_list: Array.from({ length: play }, (_, d) => (lists[d] || []).length),
  };
  return new Game('g999', raw, RULES);
}

// A flat bar at price p
export const flat = p => [p, p, p, p];
export const bar = (o, h, l, c) => [o, h, l, c];
