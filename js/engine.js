// The trading engine: orders, fills, stops, Phase 2, charges, NAV and rule breaks.
// No screen code, so it runs in Node for the tests. All state is plain JSON (saved after every step).
//
// Time: the book always sits at the CLOSE of shown day `i`. "At close" orders fill at that close.
// Every other order fills on a later bar, by the fill table in SPEC.md section 5, assuming the worst
// inside a bar: entry and stop in one bar → stopped out; stop and target in one bar → the stop wins;
// a locked bar (O = H = L = C) fills nothing.
import { buyBreaks, stopPct, v3Qty, BREAK, NOTES, countsForSector } from './rules.js';
import { sizeLevel } from './sizing.js';

// Equity delivery, zero-brokerage broker (Zerodha's charges page, checked 5 Dec 2026).
// STT is rounded to the rupee per fill, as on a contract note; the rest to the paisa.
export const RATES = {
  stt: 0.001, txn: 0.0000307, sebi: 10 / 1e7, ipft: 0.01 / 1e7, stamp: 0.00015, gst: 0.18, dp: 15.34, flat: 0.001,
};
const r2 = x => Math.round(x * 100) / 100;

export function charges(side, value, model = 'itemised', dp = false) {
  if (model === 'none') return { total: 0, lines: {} };
  if (model === 'flat') { const f = r2(value * RATES.flat); return { total: f, lines: { flat: f } }; }
  const L = {
    stt: Math.round(value * RATES.stt),
    txn: r2(value * RATES.txn),
    sebi: r2(value * RATES.sebi),
    ipft: r2(value * RATES.ipft),
    stamp: side === 'buy' ? r2(value * RATES.stamp) : 0,
    dp: side === 'sell' && dp ? RATES.dp : 0,
  };
  L.gst = r2((L.txn + L.sebi + L.ipft) * RATES.gst);
  return { total: r2(Object.values(L).reduce((a, b) => a + b, 0)), lines: L };
}

export function newState(game, opts = {}) {
  return {
    v: 1, i: game.lead + (opts.day || 0), cash: game.rules.capital, model: opts.model || 'itemised',
    seq: 0, orders: [], pos: {}, trades: [], breaks: [], fills: [], nav: {}, dp: {}, checked: -1, done: false,
    rk: { tier: 0, snaps: [] },          // v3's size level: the step carried over, one [base, equity] per closed day
  };
}

export class Book {
  constructor(game, state) {
    this.g = game;
    this.s = state || newState(game);
    this.s.nav[this.s.i] ??= this.nav();
    this.s.rk ??= { tier: 0, snaps: [] };   // games saved before the size level start it from here
  }

  // ─── reading the book ────────────────────────────────────────────────────
  get i() { return this.s.i; }
  get d() { return this.s.i - this.g.lead; }
  st(t) { return this.g.stock(t); }
  bar(t, i) {
    const s = this.st(t);
    return Number.isNaN(s.c[i]) ? null : { o: r2(s.o[i]), h: r2(s.h[i]), l: r2(s.l[i]), c: r2(s.c[i]), lk: s.lk.has(i) };
  }
  lastClose(t, i = this.s.i) {
    const c = this.st(t).c;
    for (let k = i; k >= 0; k--) if (!Number.isNaN(c[k])) return r2(c[k]);
    return NaN;
  }
  positions() { return Object.values(this.s.pos); }
  nav(i = this.s.i) { return r2(this.s.cash + this.positions().reduce((a, p) => a + p.qty * this.lastClose(p.t, i), 0)); }
  posRisk(p) {
    if (p.phase === 2) return 0;
    if (p.stop == null) return p.qty * p.avg * this.g.rules.stop_cap_pct / 100;
    return Math.max(0, p.qty * (p.avg - p.stop));
  }
  // v3's heat: each open position's risk at entry (quantity × entry − first stop), kept until it is sold,
  // Phase 2 included. posRisk above is the risk to the current stop, shown per position.
  posRisk0(p) {
    if (p.stop0 == null) return p.qty * p.avg * this.g.rules.stop_cap_pct / 100;
    return Math.max(0, p.qty * (p.avg - p.stop0));
  }
  heat() { return this.positions().reduce((a, p) => a + this.posRisk0(p), 0); }
  // v3's sizing base: start capital plus closed results, never open profit. Summed from the results
  // themselves (not from cash), so a buy never moves it, and with v3's own arithmetic: the results
  // added up in order, unrounded, then added to capital. That matters because v3's first size step
  // reacts to any dip below its recent average, even float noise after a quiet stretch.
  // A part-sold position counts what its sales made.
  base() {
    let realised = 0;
    for (const t of this.s.trades) realised += t.net;
    for (const p of this.positions()) {
      const tr = p.trade;
      if (tr.sellQty > 0) realised += tr.sellVal - tr.sellQty * tr.buyVal / tr.buyQty - tr.charges;
    }
    return this.g.rules.capital + realised;
  }
  snapToday(i = this.s.i) {
    const b = this.base();
    return [b, b + this.positions().reduce((a, p) => a + (this.lastClose(p.t, i) - p.avg) * p.qty, 0)];
  }
  // today's size level (full or a cut size) and what it allows: v3's risk per trade and heat cap
  level() {
    const base = this.base();
    const rk = this.s.rk, tier = rk.cur && rk.cur.i === this.s.i ? rk.cur.tier : rk.tier;
    const lv = sizeLevel(this.g.rules.sizing, [...rk.snaps, this.snapToday()], base, tier);
    const p = this.g.rules;
    return { ...lv, base, risk: base * p.risk_pct / 100 * lv.mult, heatCap: base * p.heat_cap_pct / 100 };
  }
  blocked() { return this.s.orders.filter(o => o.status === 'open' && o.side === 'buy').reduce((a, o) => a + o.block, 0); }
  available() { return r2(this.s.cash - this.blocked()); }
  sectorCount(sector) { return this.positions().filter(p => p.sector === sector).length; }
  openOrders() { return this.s.orders.filter(o => o.status === 'open'); }
  onList(t, i) { return this.g.list(i - this.g.lead).some(x => x.t === t); }

  // v3's suggestion for buying t at `entry` (default: today's close) with v3's stop
  suggest(t, entry = this.lastClose(t)) {
    const sp = stopPct(this.g, t, this.s.i);
    const stop = r2(Math.round(entry * (1 - sp / 100) / this.g.tick) * this.g.tick);
    const qty = v3Qty(this.level(), this.heat(), this.available(), entry, stop);
    return { stop, stopPct: sp, qty };
  }

  // ─── actions at the current close ─────────────────────────────────────────
  // o: { t, side, type: 'close'|'market'|'limit'|'slm', qty, limit, trigger, stop, target, valid: 'gtc'|'day' }
  place(o) {
    const s = this.s, i = s.i, ev = [];
    if (s.done) return this.reject(o, 'The game is over', ev);
    const order = { id: ++s.seq, t: o.t, side: o.side, type: o.type, qty: Number(o.qty), limit: o.limit ?? null,
                    trigger: o.trigger ?? null, stop: o.stop ?? null, target: o.target ?? null, valid: o.valid || 'gtc',
                    placed: i, status: 'open', block: 0, reason: '' };
    const b = this.bar(o.t, i), ltp = this.lastClose(o.t);
    if (!(order.qty > 0)) return this.reject(order, 'Quantity must be above zero', ev);
    const ref = order.type === 'limit' ? order.limit : order.type === 'slm' ? order.trigger : ltp;
    order.ref = ref;
    if (order.type === 'limit' && !(order.limit > 0)) return this.reject(order, 'Set a limit price', ev);
    if (order.type === 'slm' && !(order.trigger > ltp)) return this.reject(order, 'An SL-M buy trigger must be above the last price', ev);
    if (order.type === 'close') {
      if (!b) return this.reject(order, 'No trade in this stock today', ev);
      if (b.lk) return this.reject(order, 'Locked at its circuit: nothing fills at this close', ev);
    }
    if (order.side === 'buy') {
      if (!(order.stop > 0) || order.stop >= ref) return this.reject(order, 'Set a stop-loss below the entry price', ev);
      if (order.target != null && !(order.target > ref)) return this.reject(order, 'The target must be above the entry price', ev);
      const need = order.qty * ref * (order.type === 'market' ? 1.02 : 1) + charges('buy', order.qty * ref, s.model).total;
      if (need > this.available() + 1e-6) {
        return this.reject(order, `Not enough cash: needs ${Math.ceil(need).toLocaleString('en-IN')}, available ${Math.floor(this.available()).toLocaleString('en-IN')}`, ev);
      }
      // rule checks use the price the order was placed at; kept for the fill
      order.chk = this.check(o.t, i);
      order.block = order.type === 'close' ? 0 : r2(need);
    } else {
      const p = s.pos[o.t];
      const pending = this.openOrders().filter(x => x.side === 'sell' && x.t === o.t).reduce((a, x) => a + x.qty, 0);
      if (!p || order.qty > p.qty - pending + 1e-9) return this.reject(order, 'You do not hold that many shares', ev);
      if (order.type !== 'close' && order.type !== 'market') return this.reject(order, 'Sells are at close or market', ev);
    }
    s.orders.push(order);
    if (order.type === 'close') {
      if (order.side === 'buy') this.fillBuy(order, i, b.c, i, ev);
      else this.fillSell(order.t, order.qty, i, b.c, 'Sell at close', ev, order);
    } else {
      ev.push({ k: 'placed', t: order.t, text: `Order #${order.id} placed: ${order.side.toUpperCase()} ${order.qty} ${order.t} ${typeName(order)}` });
    }
    this.s.nav[i] = this.nav();
    return { ok: order.status !== 'rejected', order, ev };
  }

  reject(order, why, ev) {
    order.id ??= ++this.s.seq;
    Object.assign(order, { status: 'rejected', reason: why, placed: this.s.i });
    this.s.orders.push(order);
    ev.push({ k: 'reject', t: order.t, text: `Order rejected: ${why}` });
    return { ok: false, order, ev };
  }

  cancel(id) {
    const o = this.s.orders.find(x => x.id === id && x.status === 'open');
    if (!o) return false;
    Object.assign(o, { status: 'cancelled', reason: 'Cancelled by you', doneI: this.s.i });
    return true;
  }

  setStop(t, price) {
    const p = this.s.pos[t];
    if (!p) return { ok: false, why: 'No position' };
    const ltp = this.lastClose(t);
    if (price != null && !(price > 0 && price < ltp)) return { ok: false, why: 'The stop must be above zero and below the last price' };
    const ev = [];
    if (p.phase === 1) {
      if (price == null) this.addBreak('stop_removed', t, `Stop at ${p.stop.toFixed(2)} removed in Phase 1`, p, ev);
      else if (p.stop != null && price < p.stop - 1e-9) this.addBreak('stop_widened', t, `Stop moved down from ${p.stop.toFixed(2)} to ${price.toFixed(2)}`, p, ev);
    }
    p.stop = price;
    if (price != null && p.stopId == null) p.stopId = ++this.s.seq;
    return { ok: true, ev };
  }

  setTarget(t, price) {
    const p = this.s.pos[t];
    if (!p) return { ok: false, why: 'No position' };
    if (price != null && !(price > this.lastClose(t))) return { ok: false, why: 'The target must be above the last price' };
    p.target = price;
    if (price != null && p.targetId == null) p.targetId = ++this.s.seq;
    return { ok: true, ev: [] };
  }

  // The breaks a buy would log if it filled now at `ref` (for the order ticket's warnings)
  previewBuy(t, qty, ref, stop) {
    const st = this.st(t);
    const c = this.check(t, this.s.i);
    return buyBreaks({ rules: this.g.rules, gate: this.g.gate(this.s.i), onList: c.onList, held: !!this.s.pos[t],
                       nav: c.nav, base: c.base, riskCap: c.riskCap, heatCap: c.heatCap, heatBefore: c.heat, qty, ref, stop,
                       posCount: this.positions().length,
                       sector: st.sector, sectorCount: countsForSector(st.sector) ? this.sectorCount(st.sector) : 0 });
  }

  // What a buy is checked against: v3's limits as they stood when the order went in
  check(t, i) {
    const lv = this.level();
    return { nav: this.nav(), heat: this.heat(), onList: this.onList(t, i), base: lv.base, riskCap: lv.risk, heatCap: lv.heatCap };
  }

  // What v3 would do at this close: sell everything (gate closed) and Phase 2 exits
  prompts() {
    const i = this.s.i, out = [];
    const gate = this.g.gate(i);
    if (!gate.hold && this.positions().length) out.push({ k: 'gate', t: null });
    for (const p of this.positions()) {
      if (p.phase === 2 && i > p.entryI && this.st(p.t).c[i] < this.st(p.t).ema[i]) out.push({ k: 'p2', t: p.t });
    }
    return out;
  }

  // ─── fills ───────────────────────────────────────────────────────────────
  fillBuy(order, i, px, gateI, ev) {
    const s = this.s, t = order.t, rules = this.g.rules;
    px = r2(px);
    if (order.stop != null && px <= order.stop) {
      Object.assign(order, { status: 'cancelled', reason: `Would fill at ${px}, at or below its stop ${order.stop}`, doneI: i });
      ev.push({ k: 'cancel', t, text: `#${order.id} ${t} cancelled: it would fill at ${px}, at or below its stop` });
      return false;
    }
    const value = order.qty * px;
    const ch = charges('buy', value, s.model);
    // (s.noCashCheck only in the v3 replay test: v3's research book does not check cash at entry)
    if (!s.noCashCheck && value + ch.total > s.cash - (this.blocked() - order.block) + 1e-6) {
      Object.assign(order, { status: 'rejected', reason: 'Not enough cash at the fill', doneI: i });
      ev.push({ k: 'reject', t, text: `#${order.id} ${t} rejected: not enough cash at the fill` });
      return false;
    }
    const held = !!s.pos[t];
    const st = this.st(t);
    const chk = order.chk || this.check(t, i);
    const found = buyBreaks({ rules, gate: this.g.gate(gateI), onList: chk.onList, held, nav: chk.nav, base: chk.base,
                              riskCap: chk.riskCap, heatCap: chk.heatCap, heatBefore: chk.heat,
                              qty: order.qty, ref: order.ref ?? px, stop: order.stop, posCount: this.positions().length,
                              sector: st.sector, sectorCount: countsForSector(st.sector) ? this.sectorCount(st.sector) : 0 });
    s.cash = r2(s.cash - value - ch.total);
    Object.assign(order, { status: 'filled', fillI: i, fillPx: px, charges: ch.total, doneI: i, block: 0 });
    let p = s.pos[t];
    if (!p) {
      // v3 carries the sized step from one new position to the next, within the day too: while the
      // loss breaker is on, each further buy that day sizes one step smaller
      s.rk.cur = { i, tier: this.level().next };
      p = s.pos[t] = { t, sector: st.sector, qty: 0, avg: 0, entry: px, entryI: i, stop: order.stop, stop0: order.stop,
                       target: order.target, hi: px, phase: 1, stopId: ++s.seq, targetId: order.target != null ? ++s.seq : null,
                       trade: { id: ++s.seq, t, entryI: i, buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0, charges: 0,
                                risk0: order.qty * (px - order.stop), maxQty: 0 } };
    } else {
      if (order.stop != null && p.phase === 1 && (p.stop == null || order.stop < p.stop - 1e-9)) {
        found.push(['stop_widened', `Stop moved down from ${p.stop} to ${order.stop} when adding`]);
      }
      if (order.stop != null) p.stop = order.stop;
      if (order.target != null) { p.target = order.target; p.targetId ??= ++s.seq; }
    }
    p.avg = (p.avg * p.qty + px * order.qty) / (p.qty + order.qty);
    p.qty += order.qty;
    Object.assign(p.trade, { buyQty: p.trade.buyQty + order.qty, buyVal: p.trade.buyVal + value,
                             charges: r2(p.trade.charges + ch.total), maxQty: Math.max(p.trade.maxQty, p.qty) });
    s.fills.push({ i, t, side: 'buy', qty: order.qty, px, charges: ch.total, lines: ch.lines, order: order.id, why: typeName(order) });
    ev.push({ k: 'fill', t, text: `Bought ${fmtQ(order.qty)} ${t} at ${px.toFixed(2)} (${typeName(order)})` });
    for (const [rule, detail] of found) this.addBreak(rule, t, detail, p, ev, i);
    const risk = order.qty * (px - order.stop), cap = chk.riskCap ?? chk.nav * rules.risk_pct / 100, per = chk.base ?? chk.nav;
    if (!found.some(f => f[0] === 'size') && order.ref != null && px > order.ref && risk > cap + (px - order.stop)) {
      this.addBreak('gap_risk', t, `Filled at ${px.toFixed(2)} above ${order.ref.toFixed(2)}: risk ${(risk / per * 100).toFixed(2)}% of capital`, p, ev, i);
    }
    return true;
  }

  fillSell(t, qty, i, px, why, ev, order = null) {
    const s = this.s, p = s.pos[t];
    px = r2(px);
    qty = Math.min(qty, p.qty);
    const value = qty * px;
    const key = `${t}|${i}`;
    const ch = charges('sell', value, s.model, !s.dp[key]);
    s.dp[key] = 1;
    s.cash = r2(s.cash + value - ch.total);
    p.qty -= qty;
    Object.assign(p.trade, { sellQty: p.trade.sellQty + qty, sellVal: p.trade.sellVal + value, charges: r2(p.trade.charges + ch.total) });
    if (order) Object.assign(order, { status: 'filled', fillI: i, fillPx: px, charges: ch.total, doneI: i });
    s.fills.push({ i, t, side: 'sell', qty, px, charges: ch.total, lines: ch.lines, order: order ? order.id : null, why });
    ev.push({ k: why === 'Stop' ? 'stop' : why === 'Target' ? 'target' : 'fill', t, text: `Sold ${fmtQ(qty)} ${t} at ${px.toFixed(2)} (${why})` });
    if (p.qty <= 1e-9) this.closeTrade(p, i, why);
  }

  closeTrade(p, i, why) {
    const s = this.s, tr = p.trade;
    const gross = r2(tr.sellVal - tr.buyVal), net = r2(gross - tr.charges);
    s.trades.push({ id: tr.id, t: p.t, sector: p.sector, entryI: tr.entryI, exitI: i, qty: tr.maxQty, buyQty: tr.buyQty,
                    avg: r2(tr.buyVal / tr.buyQty), exit: r2(tr.sellVal / tr.sellQty), gross, charges: tr.charges, net,
                    r: tr.risk0 > 0 ? Math.round(net / tr.risk0 * 100) / 100 : null, why,
                    breaks: s.breaks.filter(b => b.trade === tr.id && !NOTES.has(b.rule)).map(b => b.rule) });
    delete s.pos[p.t];
    for (const o of this.openOrders()) {
      if (o.t === p.t && o.side === 'sell') Object.assign(o, { status: 'cancelled', reason: 'Position closed', doneI: i });
    }
  }

  addBreak(rule, t, detail, p, ev, i = this.s.i) {
    const b = { i, t, rule, detail, trade: p ? p.trade.id : null };
    this.s.breaks.push(b);
    ev.push({ k: NOTES.has(rule) ? 'note' : 'break', t, text: `${NOTES.has(rule) ? 'Note' : 'Rule break'}: ${BREAK[rule]} · ${t} · ${detail}` });
    return ev;
  }

  // ─── moving on ───────────────────────────────────────────────────────────
  // Close-of-day checks for today, then the next bar for every stock with an order or a position.
  advance() {
    const s = this.s, ev = [];
    if (s.done || s.i >= this.g.n - 1) return ev;
    this.endOfDay(ev);
    const j = s.i + 1;
    const touched = new Set([...Object.keys(s.pos), ...this.openOrders().map(o => o.t)]);
    for (const t of touched) {
      const b = this.bar(t, j);
      if (!b) continue;
      if (b.lk) {
        if (s.pos[t] || this.openOrders().some(o => o.t === t)) ev.push({ k: 'note', t, text: `${t} locked at its circuit: nothing filled` });
        continue;
      }
      // 1. market sells at the open
      for (const o of this.openOrders().filter(x => x.t === t && x.side === 'sell')) {
        if (s.pos[t]) this.fillSell(t, o.qty, j, b.o, 'Market sell', ev, o);
      }
      // 2. stop, then target, on positions opened before this bar
      const p = s.pos[t];
      if (p && p.entryI < j) {
        if (p.stop != null && (b.o <= p.stop || b.l <= p.stop)) this.fillSell(t, p.qty, j, Math.min(b.o, p.stop), 'Stop', ev);
        else if (p.target != null && (b.o >= p.target || b.h >= p.target)) this.fillSell(t, p.qty, j, Math.max(b.o, p.target), 'Target', ev);
      }
      // 3. pending buys
      for (const o of this.openOrders().filter(x => x.t === t && x.side === 'buy')) {
        const px = o.type === 'market' ? b.o
          : o.type === 'limit' ? (b.o <= o.limit ? b.o : b.l <= o.limit ? o.limit : null)
            : (b.o >= o.trigger ? b.o : b.h >= o.trigger ? o.trigger : null);
        if (px == null) continue;
        if (this.fillBuy(o, j, px, j - 1, ev)) {
          const q = s.pos[t];
          if (q && q.stop != null && b.l <= q.stop) this.fillSell(t, q.qty, j, Math.min(px, q.stop), 'Stop', ev);  // same bar: worst case
        }
      }
      // 4. Phase 2: the high since entry (days after the entry day) reaches the unlock level
      const q = s.pos[t];
      if (q && q.entryI < j) {
        q.hi = Math.max(q.hi, b.h);
        if (q.phase === 1 && q.hi >= q.entry * (1 + this.g.rules.phase2_unlock_pct / 100)) {
          q.phase = 2;
          ev.push({ k: 'note', t, text: `${t} is in Phase 2: v3 now sells on a close below the ${this.g.rules.phase2_ema}-day EMA` });
        }
      }
    }
    // day orders end; market orders stay until the stock next trades
    for (const o of this.openOrders()) {
      if (o.valid === 'day' && o.type !== 'market' && o.placed < j) Object.assign(o, { status: 'cancelled', reason: 'Day order expired', doneI: j });
    }
    s.i = j;
    s.nav[j] = this.nav();
    return ev;
  }

  endOfDay(ev) {
    const s = this.s, i = s.i;
    if (s.checked >= i) return;
    s.checked = i;
    // v3's size level moves on at each close: today's [base, equity] joins the record, and the step
    // carried to tomorrow is the daily check, or on a day with a new position the last one's sized step
    const lv = this.level();
    s.rk.snaps.push(this.snapToday());
    s.rk.tier = s.rk.cur && s.rk.cur.i === i ? s.rk.cur.tier : lv.tier;
    const gate = this.g.gate(i);
    // Each is logged once: held_gate once per closed-gate stretch (not on the day bought, which the
    // buy's own break covers), missed_p2 once per position.
    for (const p of this.positions()) {
      if (!gate.hold) {
        if (!p.gateOut && i > p.entryI) this.addBreak('held_gate', p.t, 'v3 sold everything at that close', p, ev, i);
        p.gateOut = true;
      } else {
        p.gateOut = false;
        if (!p.p2Missed && p.phase === 2 && i > p.entryI && this.st(p.t).c[i] < this.st(p.t).ema[i]) {
          p.p2Missed = true;
          this.addBreak('missed_p2', p.t, `Closed below the ${this.g.rules.phase2_ema}-day EMA; v3 sold at that close`, p, ev, i);
        }
      }
    }
  }

  // Last day: anything still open is sold at the last close.
  finish() {
    const s = this.s, ev = [];
    if (s.done) return ev;
    this.endOfDay(ev);
    for (const o of this.openOrders()) Object.assign(o, { status: 'cancelled', reason: 'Game ended', doneI: s.i });
    for (const p of this.positions()) this.fillSell(p.t, p.qty, s.i, this.lastClose(p.t), 'Time exit', ev);
    s.nav[s.i] = this.nav();
    s.done = true;
    return ev;
  }
}

export function typeName(o) {
  return o.type === 'close' ? 'at close' : o.type === 'market' ? 'market'
    : o.type === 'limit' ? `limit ${o.limit}` : `SL-M ${o.trigger}`;
}
const fmtQ = q => (Number.isInteger(q) ? q.toLocaleString('en-IN') : q.toFixed(2));
