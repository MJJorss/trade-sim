// Indicators worked out in the app from the shipped prices, over each stock's OWN bars
// (its warm-up bars, then the shown days it traded; days it did not trade are skipped).
// The same method is proved against the full price history by build test 7, and the
// JS tests compare these functions with pandas on sampled stocks.

export const MA_LENS = [20, 50, 150, 200];

function sma(x, w) {
  const out = new Float64Array(x.length).fill(NaN);
  let sum = 0;
  for (let j = 0; j < x.length; j++) {
    sum += x[j];
    if (j >= w) sum -= x[j - w];
    if (j >= w - 1) out[j] = sum / w;
  }
  return out;
}

function rollExt(x, w, isMax) {
  const out = new Float64Array(x.length).fill(NaN);
  const dq = [];                       // indexes, values monotonic
  for (let j = 0; j < x.length; j++) {
    while (dq.length && (isMax ? x[dq[dq.length - 1]] <= x[j] : x[dq[dq.length - 1]] >= x[j])) dq.pop();
    dq.push(j);
    if (dq[0] <= j - w) dq.shift();
    if (j >= w - 1) out[j] = x[dq[0]];
  }
  return out;
}

// pandas ewm(adjust=False): y0 = x0, y = y + a (x - y); values before minPeriods are NaN
function ewm(x, a, minPeriods = 1) {
  const out = new Float64Array(x.length).fill(NaN);
  let y = NaN;
  for (let j = 0; j < x.length; j++) {
    y = j === 0 ? x[0] : y + a * (x[j] - y);
    if (j >= minPeriods - 1) out[j] = y;
  }
  return out;
}

// s: one stock from a game file (prices in ticks). Returns arrays over the game's shown days
// (NaN where the stock did not trade) for prices, rel. volume and every indicator.
export function computeStock(s, tick, emaLen) {   // emaLen: the rules card's Phase 2 EMA
  const n = s.c.length;
  const oc = [], oh = [], ol = [], pos = [];
  for (let j = 0; j < s.w.c.length; j++) { oc.push(s.w.c[j] * tick); oh.push(s.w.h[j] * tick); ol.push(s.w.l[j] * tick); pos.push(-1); }
  for (let i = 0; i < n; i++) {
    if (s.c[i] == null) continue;
    oc.push(s.c[i] * tick); oh.push(s.h[i] * tick); ol.push(s.l[i] * tick); pos.push(i);
  }
  const tr = oc.map((_, j) => j === 0 ? oh[0] - ol[0]
    : Math.max(oh[j] - ol[j], Math.abs(oh[j] - oc[j - 1]), Math.abs(ol[j] - oc[j - 1])));
  const own = {
    ma20: sma(oc, 20), ma50: sma(oc, 50), ma150: sma(oc, 150), ma200: sma(oc, 200),
    hi52: rollExt(oh, 250, true), lo52: rollExt(ol, 250, false),
    atr: ewm(tr, 1 / 14, 14), ema: ewm(oc, 2 / (emaLen + 1)),
  };
  const blank = () => new Float64Array(n).fill(NaN);
  const out = { n, o: blank(), h: blank(), l: blank(), c: blank(), rv: blank(), prev: blank() };
  for (const k in own) out[k] = blank();
  for (let j = 0; j < pos.length; j++) {
    const i = pos[j];
    if (i < 0) continue;
    out.o[i] = s.o[i] * tick; out.h[i] = s.h[i] * tick; out.l[i] = s.l[i] * tick; out.c[i] = s.c[i] * tick;
    out.rv[i] = s.rv[i] == null ? NaN : s.rv[i] / 100;
    out.prev[i] = j > 0 ? oc[j - 1] : NaN;
    for (const k in own) out[k][i] = own[k][j];
  }
  out.lk = new Set(s.lk);
  return out;
}

// Weekly candles from shown days 0..upto (inclusive) only: the current week is partial.
// wk = week number of each shown day. Returns [{i (first day), o, h, l, c, rv, last}].
export function weeklyBars(st, wk, upto) {
  const out = [];
  let cur = null;
  for (let i = 0; i <= upto; i++) {
    if (Number.isNaN(st.c[i])) continue;
    if (!cur || cur.w !== wk[i]) {
      cur = { w: wk[i], i, o: st.o[i], h: st.h[i], l: st.l[i], c: st.c[i], rvs: 0, rvn: 0, last: i };
      out.push(cur);
    }
    cur.h = Math.max(cur.h, st.h[i]); cur.l = Math.min(cur.l, st.l[i]); cur.c = st.c[i]; cur.last = i;
    if (!Number.isNaN(st.rv[i])) { cur.rvs += st.rv[i]; cur.rvn++; }
  }
  for (const b of out) b.rv = b.rvn ? b.rvs / b.rvn : NaN;
  return out;
}

export function smaOf(values, w) {
  return Array.from(sma(Float64Array.from(values), w));
}
