// Report card and reveal: shown only for a finished game. The reveal file is decrypted here, kept in
// memory while the page is open, and never saved.
import { createChart, createSeriesMarkers, CandlestickSeries, LineSeries, BaselineSeries, LineStyle, CrosshairMode }
  from '../../vendor/lightweight-charts-5.3.0.mjs';
import { Game } from '../game.js';
import { store, isPast, baseId, playNo } from '../store.js';
import { BREAK } from '../rules.js';
import { curves, drawdowns, v3Trades, tradeStats, matchTrades, summarize } from '../report.js';
import { px, inr, lakh, pct, num, cls, esc } from '../fmt.js';

const DAY = 86400;
const C = { you: '#4184f3', v3: '#f5a623', idx: '#9aa1b1', up: '#26a69a', down: '#ef5350' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = s => { const [y, m, d] = s.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

const chartOpts = label => ({
  autoSize: true,
  layout: { background: { type: 'solid', color: '#0e1117' }, textColor: '#7c8496', fontSize: 11,
            panes: { separatorColor: '#232a37', enableResize: false } },
  grid: { vertLines: { color: '#151a24' }, horzLines: { color: '#151a24' } },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderColor: '#232a37' },
  timeScale: { borderColor: '#232a37', rightOffset: 2, tickMarkFormatter: label },
  localization: { timeFormatter: label },
  handleScroll: { vertTouchDrag: false },
});

// Works out (and saves) a finished play's result numbers. Used by the report and the journal.
// key: a game id (its current play) or `id-n` (a past play).
export async function loadFinished(vault, rules, key) {
  const saved = store.played(key), id = baseId(key);
  if (!saved || saved.status !== 'done' || !saved.book) return null;
  const [raw, rv] = await Promise.all([vault.game(id), vault.reveal(id)]);
  const game = new Game(id, raw, rules);
  game.card = rules;
  const result = summarize(game, saved.book, rv);
  store.setPlayed(key, { ...store.played(key), result });
  return { game, rv, saved: { ...saved, result }, key };
}

export async function showReport(app, { vault, rules, id }) {
  app.innerHTML = `<main class="page narrow"><p class="mute">Opening the report card for game ${parseInt(id.slice(1), 10)}…</p></main>`;
  const got = await loadFinished(vault, rules, id);
  if (!got) { location.hash = isPast(id) ? '#journal' : '#play/' + id; return { destroy() {} }; }
  return new Report(app, got);
}

// "Game 2" or "Game 2 · play 1" once a game has been played more than once
export function playLabel(key) {
  const id = baseId(key), past = store.pastPlays(id), n = parseInt(id.slice(1), 10);
  return past ? `Game ${n} · play ${playNo(key, past)}` : `Game ${n}`;
}

class Report {
  constructor(app, { game, rv, saved, key }) {
    this.key = key;
    this.g = game;
    this.rv = rv;
    this.s = saved.book;
    this.res = saved.result;
    this.names = new Map(rv.stocks.map(x => [x.t, x]));
    this.mine = this.s.trades;
    this.v3 = v3Trades(rv, game);
    this.charts = [];
    this.render(app);
  }

  name(t) { const x = this.names.get(t); return x ? x.symbol : t; }
  day(i) { return this.g.label(i); }

  render(app) {
    const g = this.g, r = this.res, rv = this.rv, n = parseInt(g.id.slice(1), 10);
    const cap = g.rules.capital;
    const clean = this.mine.filter(t => !t.breaks.length), dirty = this.mine.filter(t => t.breaks.length);
    const st = { you: tradeStats(this.mine), clean: tradeStats(clean), dirty: tradeStats(dirty), v3: tradeStats(this.v3) };
    const note = this.rulesNote();
    const verdict = r.you > r.v3 ? `You beat v3's own book by ${num(r.you - r.v3, 2)} points.`
      : r.you < r.v3 ? `v3's own book beat you by ${num(r.v3 - r.you, 2)} points.` : 'You and v3 finished level.';
    const traded = [...new Set([...this.mine.map(t => t.t), ...this.v3.map(t => t.t)])];

    app.innerHTML = `
    <main class="page report">
      <div class="pagehead">
        <h1>${playLabel(this.key)} · report card</h1>
        <span class="mute">${fmtDate(rv.dates.start)} – ${fmtDate(rv.dates.end)} · ${g.play} trading days</span>
        <span class="sp"></span>
        ${isPast(this.key) ? '' : `<button class="btn primary" id="rcAgain" title="Start this game again from day 1; this play stays in your journal">Play again</button>
        <a class="btn" href="#play/${g.id}">Look at the game</a>`}<a class="btn" href="#journal">Journal</a><a class="btn" href="#games">Games</a>
      </div>
      <p class="lead">${esc(verdict)} The Midcap index moved ${pct(r.idx)} over the same days.</p>
      <div class="rc-tiles">
        ${tile('You', r.you, r.ddYou, `${plural(st.you.n, 'trade')} · ${st.clean.n} clean`, 'you')}
        ${tile("v3's own book", r.v3, r.ddV3, plural(st.v3.n, 'trade'), 'v3')}
        ${tile('Midcap index', r.idx, r.ddIdx, 'buy and hold', 'idx')}
      </div>
      <div class="rc-box"><div class="rc-legend"><span class="k you">You</span><span class="k v3">v3's own book</span><span class="k idx">Midcap</span>
        <span class="mute">all from ${lakh(cap)} · lower pane: drawdown from the peak</span></div>
        <div class="rc-chart" id="rcCurve"></div></div>

      <h2>Numbers</h2>
      <table class="grid-t rc-num"><thead><tr><th></th><th>You, all trades</th><th>Clean trades</th><th>Rule-break trades</th><th>v3's own book</th></tr></thead><tbody>
        ${row('Trades', [st.you.n, st.clean.n, st.dirty.n, st.v3.n].map(x => x))}
        ${row('Won', [st.you, st.clean, st.dirty, st.v3].map(x => x.n ? `${x.wins} (${Math.round(x.winPct)}%)` : '—'))}
        ${row('Average R', [st.you, st.clean, st.dirty, st.v3].map(x => colr(x.avgR, num(x.avgR, 2) + (Number.isFinite(x.avgR) ? 'R' : ''))))}
        ${row('Net P&amp;L', [st.you, st.clean, st.dirty, st.v3].map(x => colr(x.net, inr(x.net))))}
        ${row('Charges', [inr(st.you.charges), inr(st.clean.charges), inr(st.dirty.charges), '<span class="mute">in the P&amp;L</span>'])}
        ${row('Gross P&amp;L', [inr(st.you.gross), inr(st.clean.gross), inr(st.dirty.gross), '—'])}
        ${row('Return', [colr(r.you, pct(r.you)), '', '', colr(r.v3, pct(r.v3))])}
        ${row('Max drawdown', [colr(r.ddYou, pct(r.ddYou)), '', '', colr(r.ddV3, pct(r.ddV3))])}
      </tbody></table>
      <p class="mute small">A trade with any rule break counts as a rule-break trade. v3's trades still open at the end are marked at the last close.</p>

      <h2>Rule breaks <span class="mute">${this.breakTotal()}</span></h2>
      ${this.breaksHtml()}

      <h2>Your trades and v3's</h2>
      <p class="mute small">Matched by stock. Tap a row to see that stock's chart below.</p>
      ${this.tradesHtml()}

      <h2>The reveal</h2>
      <p class="mute small">Every stock you or v3 traded, with its real name and real prices. The chart runs to 60 trading days after the game.</p>
      <div class="rc-chips" id="rcChips">${traded.map(t => `<button class="chip" data-t="${esc(t)}">${esc(this.name(t))}</button>`).join('') || '<span class="mute">No trades in this game.</span>'}</div>
      <div class="rc-box" id="rcStockBox" ${traded.length ? '' : 'hidden'}><div class="rc-legend" id="rcStockHead"></div><div class="rc-chart tall" id="rcStock"></div></div>
      ${note ? `<p class="mute small rc-note">${esc(note)}</p>` : ''}
    </main>`;
    this.$ = s => app.querySelector(s);
    const again = this.$('#rcAgain');
    if (again) again.onclick = () => {
      const k = store.pastPlays(g.id) + 1;
      if (!confirm(`Play game ${n} again from day 1?\n\nThis play is kept in your journal as play ${k}. You already know how this period went, so treat the new play as practice.`)) return;
      store.playAgain(g.id);
      location.hash = '#play/' + g.id;
    };
    this.curveChart();
    app.querySelector('.report').onclick = e => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      this.showStock(b.dataset.t);
      if (b.closest('table')) this.$('#rcStockBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    if (traded.length) this.showStock(traded[0]);
  }

  rulesNote() {
    const sec = ((this.g.card && this.g.card.sections) || []).find(x => /not model/i.test(x.h));
    return sec ? sec.p : '';
  }

  breakTotal() {
    const n = Object.values(this.res.breaks).reduce((a, b) => a + b, 0);
    return n ? `(${n})` : '';
  }

  breaksHtml() {
    const list = this.s.breaks.filter(b => BREAK[b.rule] && !['gap_risk'].includes(b.rule));
    if (!list.length) return `<p class="ok-line">No rule breaks. Every trade followed v3's rules.</p>`;
    const counts = Object.entries(this.res.breaks).sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `<span class="chip static">${esc(BREAK[k] || k)} <b>${v}</b></span>`).join('');
    return `<div class="rc-chips">${counts}</div>
      <table class="grid-t"><thead><tr><th>Day</th><th>Stock</th><th>Rule</th><th>What happened</th></tr></thead><tbody>
      ${list.map(b => `<tr ${b.t ? `data-t="${esc(b.t)}"` : ''}><td>${this.day(b.i)}</td><td>${esc(b.t ? this.name(b.t) : '')}</td>
        <td class="warn">${esc(BREAK[b.rule])}</td><td class="wrap">${esc(b.detail)}</td></tr>`).join('')}</tbody></table>`;
  }

  tradesHtml() {
    const rows = matchTrades(this.mine, this.v3);
    if (!rows.length) return `<p class="mute">Neither you nor v3 traded in this game.</p>`;
    const you = x => x ? `<td>${this.day(x.entryI)} → ${this.day(x.exitI)}</td><td>${px(x.avg)} → ${px(x.exit)}</td>
        <td class="${cls(x.r)}">${num(x.r, 2)}R</td><td class="${cls(x.net)}">${inr(x.net)}</td>
        <td>${esc(x.why)}</td><td>${x.breaks.length ? `<span class="tag bad" title="${esc([...new Set(x.breaks)].map(k => BREAK[k]).join(', '))}">${new Set(x.breaks).size} break${new Set(x.breaks).size > 1 ? 's' : ''}</span>` : '<span class="tag ok">clean</span>'}</td>`
      : `<td colspan="6" class="mute">not traded</td>`;
    const v3 = x => x ? `<td>${this.day(x.entryI)} → ${x.open ? 'open' : this.day(x.exitI)}</td><td>${px(x.entry)} → ${px(x.exit)}</td>
        <td class="${cls(x.r)}">${x.r == null ? '—' : num(x.r, 2) + 'R'}</td><td class="${cls(x.net)}">${inr(x.net)}</td><td>${esc(x.why)}</td>`
      : `<td colspan="5" class="mute">not traded</td>`;
    return `<div class="rc-scroll"><table class="grid-t rc-trades"><thead>
      <tr><th rowspan="2">Stock</th><th colspan="6" class="grp you">You</th><th colspan="5" class="grp v3">v3's own book</th></tr>
      <tr><th>Days</th><th>Price</th><th>R</th><th>Net</th><th>Exit</th><th>Rules</th><th>Days</th><th>Price</th><th>R</th><th>P&amp;L</th><th>Exit</th></tr></thead>
      <tbody>${rows.map(x => `<tr data-t="${esc(x.t)}" class="${x.k ? 'cont' : ''}"><td>${x.k ? '' : `<b>${esc(this.name(x.t))}</b>${x.both ? ' <span class="tag both">both</span>' : ''}`}</td>${you(x.you)}${v3(x.v3)}</tr>`).join('')}</tbody></table></div>
      <p class="mute small">Prices here are the game's disguised prices; the chart below shows real ones.
      ${this.v3.some(x => x.qty * x.entry < this.g.rules.capital / 100) ? ` Some of v3's positions are tiny (under 1% of the book) because the heat cap left little room;
        their R can look large on a few rupees.` : ''}</p>`;
  }

  // ─── charts ──────────────────────────────────────────────────────────────
  curveChart() {
    const g = this.g, cv = curves(g, this.s, this.rv);
    const label = t => 'D+' + (Math.round(t / DAY) + 1);
    const c = createChart(this.$('#rcCurve'), chartOpts(label));
    this.charts.push(c);
    const pts = a => a.map((v, d) => ({ time: d * DAY, value: v }));
    const line = (color, w, style = LineStyle.Solid, pane = 0) => c.addSeries(LineSeries, { color, lineWidth: w, lineStyle: style,
      priceLineVisible: false, lastValueVisible: pane === 0, priceFormat: { type: 'custom', formatter: pane ? v => num(v, 1) + '%' : lakh } }, pane);
    line(C.idx, 1, LineStyle.Dashed).setData(pts(cv.idx));
    line(C.v3, 2).setData(pts(cv.v3));
    line(C.you, 2).setData(pts(cv.you));
    const dd = c.addSeries(BaselineSeries, { baseValue: { type: 'price', price: 0 }, lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      topLineColor: 'transparent', topFillColor1: 'transparent', topFillColor2: 'transparent',
      bottomLineColor: C.you, bottomFillColor1: 'rgba(65,132,243,0.10)', bottomFillColor2: 'rgba(65,132,243,0.30)',
      priceFormat: { type: 'custom', formatter: v => num(v, 1) + '%' } }, 1);
    dd.setData(pts(drawdowns(cv.you)));
    line(C.v3, 1, LineStyle.Solid, 1).setData(pts(drawdowns(cv.v3)));
    const panes = c.panes();
    panes[0].setStretchFactor(2.6);
    panes[1].setStretchFactor(1);
    c.timeScale().fitContent();
  }

  showStock(t) {
    const g = this.g, x = this.names.get(t), st = g.stock(t);
    if (!x) return;
    this.$('#rcChips').querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b.dataset.t === t));
    const sc = x.scale, real = v => v / sc;
    let last = -1;
    for (let i = 0; i < g.n; i++) if (!Number.isNaN(st.c[i])) last = i;
    const after = x.after_c.map((v, k) => ({ i: last + 1 + k, v: real(v), date: x.after_dates[k] }));
    const afterAt = new Map(after.map(a => [a.i, a.date]));
    const label = tm => { const i = Math.round(tm / DAY); return afterAt.has(i) ? fmtDate(afterAt.get(i)) : g.label(i); };

    const mine = this.mine.filter(z => z.t === t), v3 = this.v3.filter(z => z.t === t);
    const ret = (a, b) => pct((b / a - 1) * 100, 1);
    this.$('#rcStockHead').innerHTML = `<b>${esc(x.symbol)}</b> <span>${esc(x.name)}</span>
      ${x.symbol_then && x.symbol_then !== x.symbol ? `<span class="mute">(then ${esc(x.symbol_then)})</span>` : ''}
      <span class="mute">was ${esc(t)} · ${esc(st.sector)}${st.size ? ' · ' + esc(st.size) : ''}</span>
      <span class="sp"></span><span class="k you">You ${mine.length}</span><span class="k v3">v3 ${v3.length}</span>
      ${after.length ? `<span class="mute">60 days later: ${ret(real(st.c[last]), after[after.length - 1].v)}</span>` : '<span class="mute">no later prices</span>'}`;

    if (this.stockChart) { this.stockChart.remove(); this.charts = this.charts.filter(c => c !== this.stockChart); }
    const c = this.stockChart = createChart(this.$('#rcStock'), chartOpts(label));
    this.charts.push(c);
    const candles = c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
    const bars = [];
    for (let i = 0; i < g.n; i++) {
      if (Number.isNaN(st.c[i])) continue;
      bars.push({ time: i * DAY, open: real(st.o[i]), high: real(st.h[i]), low: real(st.l[i]), close: real(st.c[i]) });
    }
    candles.setData(bars);
    const ma = c.addSeries(LineSeries, { color: '#4184f3', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    ma.setData(bars.map(b => ({ time: b.time, value: real(st.ma50[Math.round(b.time / DAY)]) })).filter(p => Number.isFinite(p.value)));
    if (after.length) {
      const a = c.addSeries(LineSeries, { color: '#d1d4dc', lineWidth: 2, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: true,
                                          title: 'after the game' });
      a.setData([{ time: last * DAY, value: real(st.c[last]) }, ...after.map(p => ({ time: p.i * DAY, value: p.v }))]);
    }
    const m = [];
    for (const f of this.s.fills.filter(z => z.t === t)) {
      m.push(f.side === 'buy' ? { time: f.i * DAY, position: 'belowBar', color: C.you, shape: 'arrowUp', text: 'You B ' + px(real(f.px)) }
                              : { time: f.i * DAY, position: 'aboveBar', color: C.you, shape: 'arrowDown', text: 'You S ' + px(real(f.px)) });
    }
    for (const z of v3) {
      m.push({ time: z.entryI * DAY, position: 'belowBar', color: C.v3, shape: 'arrowUp', text: 'v3 B' });
      if (!z.open) m.push({ time: z.exitI * DAY, position: 'aboveBar', color: C.v3, shape: 'arrowDown', text: 'v3 S' });
    }
    createSeriesMarkers(candles, m.sort((a, b) => a.time - b.time));
    // the game's days plus what followed; the stock's earlier history stays off to the left
    const lastT = after.length ? after[after.length - 1].i : last;
    const firstT = Math.min(g.lead - 20, ...mine.map(z => z.entryI - 20), ...v3.map(z => z.entryI - 20));
    c.timeScale().setVisibleRange({ from: Math.max(0, firstT) * DAY, to: lastT * DAY });
  }

  destroy() { for (const c of this.charts) c.remove(); this.charts = []; }
}

function tile(title, r, dd, sub, k) {
  return `<div class="rc-tile ${k}"><span class="mute">${esc(title)}</span><b class="${cls(r)}">${pct(r)}</b>
    <span class="small">max drawdown <span class="${cls(dd)}">${pct(dd)}</span></span><span class="small mute">${esc(sub)}</span></div>`;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const row = (h, cells) => `<tr><td class="mute">${h}</td>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
const colr = (x, txt) => `<span class="${cls(x)}">${txt}</span>`;
