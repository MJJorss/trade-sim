// One game in memory: the decrypted file plus the rules card's numbers.
// Days: shown index i runs 0..lead+play-1; play day d (0-based) is i = lead + d.
import { computeStock } from './indicators.js';
import { sectorRanks } from './sectors.js';

export class Game {
  constructor(id, raw, rules) {
    this.id = id;
    this.raw = raw;
    this.rules = rules.params;
    this.lead = raw.lead;
    this.play = raw.play;
    this.tick = raw.tick;
    this.n = raw.lead + raw.play;
    this.byT = new Map(raw.stocks.map(s => [s.t, s]));
    this.cache = new Map();
  }

  abs(d) { return this.lead + d; }
  label(i) { const k = i - (this.lead - 1); return 'D' + (k > 0 ? '+' : k < 0 ? '−' : '') + Math.abs(k); }

  stock(t) {
    let st = this.cache.get(t);
    if (!st) {
      const s = this.byT.get(t);
      st = computeStock(s, this.tick, this.rules.phase2_ema);
      Object.assign(st, { t, sector: s.sector, grp: s.grp || null, size: s.size });
      this.cache.set(t, st);
    }
    return st;
  }

  list(d) { return this.raw.lists[d] || []; }
  more(d) { return Math.max(0, (this.raw.n_list[d] || 0) - this.list(d).length); }

  gate(i) {
    const x = this.raw.index;
    return { c: x.c[i], ma: x.ma21[i], hold: !!x.hold[i], si: !!x.si[i], buys: !!x.buys[i] };
  }

  // sector strength table for shown day i, strongest first (cached: it is drawn on every redraw)
  sectors(i) {
    if (this._secI !== i) { this._secI = i; this._sec = sectorRanks(this.raw, i); }
    return this._sec;
  }

  // a stock's group with its rank that day, or null
  sectorOf(t, i) {
    const g = this.byT.get(t)?.grp;
    if (!g) return null;
    const all = this.sectors(i);
    const r = all.find(x => x.g === g);
    return r ? { ...r, of: all.length } : { g, rank: null, of: all.length };
  }

  nifty(i) {
    const v = this.raw.nifty;
    return { v: v[i], chg: i > 0 && v[i - 1] ? (v[i] / v[i - 1] - 1) * 100 : 0 };
  }
}
