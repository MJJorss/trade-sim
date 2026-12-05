// Main chart: three panes on one time axis, so zoom, scroll and crosshair stay lined up.
//   pane 0  the selected stock: candles, moving averages (EMA for Phase 2 later), red hold-gate shading
//   pane 1  relative volume
//   pane 2  the Midcap index as candles with its 21-day average; days below it shaded red
// Time is the shown-day index (i × 86,400 s): every label is a D-number, never a date.
import { createChart, createSeriesMarkers, CandlestickSeries, LineSeries, HistogramSeries, CrosshairMode, LineStyle }
  from '../../vendor/lightweight-charts-5.3.0.mjs';
export { LineStyle };
import { weeklyBars, smaOf } from '../indicators.js';
import { px, pct, num, cls } from '../fmt.js';

const DAY = 86400;
export const COLORS = {
  up: '#26a69a', down: '#ef5350', ma20: '#f5a623', ma50: '#4184f3', ma150: '#ab47bc', ma200: '#c8ccd6',
  ema: '#26c6da', idx: '#d1d4dc', ma21: '#f5a623',
  shade: 'rgba(239,83,80,0.30)', shadeMain: 'rgba(239,83,80,0.07)',
};
const DEFAULT_BARS = { D: 130, W: 60 };
const unit = () => ({ priceRange: { minValue: 0, maxValue: 1 } });
const quiet = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };

// Midcap bar over shown days a..b (one day, or a week). Files built before the candles carry closes
// only: then the bar opens at the previous close.
function indexBar(x, a, b) {
  const has = !!x.o;
  let o = has ? x.o[a] : x.c[Math.max(0, a - 1)], h = -Infinity, l = Infinity;
  for (let k = a; k <= b; k++) {
    const ko = has ? x.o[k] : x.c[Math.max(0, k - 1)];
    h = Math.max(h, has ? x.h[k] : Math.max(ko, x.c[k]));
    l = Math.min(l, has ? x.l[k] : Math.min(ko, x.c[k]));
  }
  if (o == null) o = x.c[a];
  return { ixo: o, ixh: h, ixl: l, ix: x.c[b] };
}

export class MainChart {
  constructor(el, legend, game) {
    this.g = game;
    this.legend = legend;
    this.tf = 'D';
    this.bars = [];
    const label = t => game.label(Math.round(t / DAY));
    const c = this.chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: 'solid', color: '#0e1117' }, textColor: '#7c8496', fontSize: 11,
                panes: { separatorColor: '#232a37', separatorHoverColor: '#2f3848', enableResize: false } },
      grid: { vertLines: { color: '#151a24' }, horzLines: { color: '#151a24' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#232a37' },
      timeScale: { borderColor: '#232a37', rightOffset: 3, minBarSpacing: 0.4, tickMarkFormatter: label },
      localization: { timeFormatter: label },
    });
    this.shade0 = c.addSeries(HistogramSeries, { ...quiet, priceScaleId: 'shade0', color: COLORS.shadeMain, autoscaleInfoProvider: unit }, 0);
    this.candles = c.addSeries(CandlestickSeries, {
      upColor: COLORS.up, downColor: COLORS.down, borderVisible: false, wickUpColor: COLORS.up, wickDownColor: COLORS.down,
      priceFormat: { type: 'price', precision: 2, minMove: game.tick } }, 0);
    this.ma = {};
    for (const k of ['ma20', 'ma50', 'ma150', 'ma200']) this.ma[k] = c.addSeries(LineSeries, { ...quiet, color: COLORS[k], lineWidth: 1 }, 0);
    this.ema = c.addSeries(LineSeries, { ...quiet, color: COLORS.ema, lineWidth: 1, lineStyle: LineStyle.Dashed, visible: false }, 0);
    c.priceScale('shade0', 0).applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } });
    this.show = { vol: true, idx: true };
    this.buildLower();
    c.subscribeCrosshairMove(p => this.showLegend(p && p.time != null ? Math.round(p.time / DAY) : null));
    this.marks = createSeriesMarkers(this.candles, []);
    this.lines = [];
    this.overlay = { lines: [], fills: [] };
    this.wireDrag(el);
  }

  // Show or hide the relative-volume and Midcap panes. A hidden pane is removed so the stock gets
  // the room; the red gate shading stays on the stock's own pane either way.
  setPanes(show) {
    if (show.vol === this.show.vol && show.idx === this.show.idx) return;
    this.show = { ...show };
    this.buildLower();
    if (this.st) this.render(this.st, this.upto);
    this.legend.classList.toggle('no-idx', !show.idx);
  }

  // (Re)creates the panes under the stock's: relative volume, then the Midcap with its average.
  buildLower() {
    const c = this.chart;
    while (c.panes().length > 1) c.removePane(c.panes().length - 1);
    this.vol = this.shade = this.idx = this.ma21 = null;
    let n = 0;
    if (this.show.vol) {
      n++;
      this.vol = c.addSeries(HistogramSeries, { ...quiet, priceFormat: { type: 'custom', minMove: 0.01, formatter: v => v.toFixed(1) + '×' } }, n);
    }
    if (this.show.idx) {
      n++;
      this.shade = c.addSeries(HistogramSeries, { ...quiet, priceScaleId: 'shade', color: COLORS.shade, autoscaleInfoProvider: unit }, n);
      this.idx = c.addSeries(CandlestickSeries, { upColor: COLORS.up, downColor: COLORS.down, borderVisible: false,
        wickUpColor: COLORS.up, wickDownColor: COLORS.down, priceLineVisible: false,
        priceFormat: { type: 'price', precision: 1, minMove: 0.1 } }, n);
      this.ma21 = c.addSeries(LineSeries, { ...quiet, color: COLORS.ma21, lineWidth: 1, lineStyle: LineStyle.Dashed }, n);
      c.priceScale('shade', n).applyOptions({ visible: false, scaleMargins: { top: 0, bottom: 0 } });
    }
    const panes = c.panes();
    panes[0].setStretchFactor(3.2);
    if (this.show.vol) panes[1].setStretchFactor(0.65);
    if (this.show.idx) panes[n].setStretchFactor(1.35);
  }

  // Position and order lines on the stock, ▲▼ at fills. The stop line ("kind: stop") can be dragged.
  setOverlay(ov, onStopDrag) {
    this.overlay = ov;
    this.onStopDrag = onStopDrag;
    this.drawOverlay();
  }

  drawOverlay() {
    for (const l of this.lines) this.candles.removePriceLine(l);
    this.lines = [];
    this.stopLine = null;
    for (const x of this.overlay.lines) {
      const l = this.candles.createPriceLine({ price: x.price, color: x.color, lineWidth: x.kind === 'stop' ? 2 : 1,
        lineStyle: x.style ?? LineStyle.Solid, axisLabelVisible: true, title: x.title });
      this.lines.push(l);
      if (x.kind === 'stop') this.stopLine = l;
    }
    const ws = this.weekStart(), wk = this.g.raw.wk;
    const at = i => (this.tf === 'D' ? i : ws.get(wk[i])) * DAY;
    const m = this.overlay.fills.filter(f => f.i <= this.upto).map(f => ({
      time: at(f.i), position: f.side === 'buy' ? 'belowBar' : 'aboveBar', color: f.side === 'buy' ? '#4184f3' : '#ff5722',
      shape: f.side === 'buy' ? 'arrowUp' : 'arrowDown', text: (f.side === 'buy' ? 'B ' : 'S ') + Math.round(f.qty).toLocaleString('en-IN'),
    })).sort((a, b) => a.time - b.time);
    this.marks.setMarkers(m);
  }

  wireDrag(el) {
    const block = e => { if (this.dragging) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); } };
    for (const k of ['mousedown', 'mousemove', 'touchstart', 'touchmove', 'wheel']) el.addEventListener(k, block, { capture: true, passive: false });
    el.addEventListener('pointerdown', e => {
      if (!this.stopLine || !this.onStopDrag) return;
      const top = el.getBoundingClientRect().top;
      const ly = this.candles.priceToCoordinate(this.stopLine.options().price);
      if (ly == null || Math.abs(e.clientY - top - ly) > (e.pointerType === 'touch' ? 14 : 7)) return;
      this.dragging = true;
      e.stopPropagation();
      this.chart.applyOptions({ handleScroll: false, handleScale: false });
      el.setPointerCapture(e.pointerId);
      const tick = this.g.tick;
      const move = ev => {
        const p = this.candles.coordinateToPrice(ev.clientY - top);
        if (p != null && p > 0) this.stopLine.applyOptions({ price: Math.round(Math.round(p / tick) * tick * 100) / 100 });
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        this.chart.applyOptions({ handleScroll: true, handleScale: true });
        setTimeout(() => { this.dragging = false; }, 0);
        this.onStopDrag(this.stopLine.options().price);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }, { capture: true });
  }

  // first game day of each week, so stock and index weekly bars share times
  weekStart() {
    if (!this._ws) {
      this._ws = new Map();
      this.g.raw.wk.forEach((w, i) => { if (!this._ws.has(w)) this._ws.set(w, i); });
    }
    return this._ws;
  }

  // Draw stock `st` and the index for shown days 0..upto. Keeps the zoom; follows the newest day if it was in view.
  render(st, upto, opts = {}) {
    const ts = this.chart.timeScale();
    const prev = this.bars.length ? ts.getVisibleLogicalRange() : null;
    const prevN = this.bars.length, prevTf = this.lastTf, prevUpto = this.upto;
    this.st = st;
    this.upto = upto;
    this.bars = this.tf === 'D' ? this.dailyBars(st, upto) : this.weeklyBarsOf(st, upto);
    const t = b => b.i * DAY;
    this.candles.setData(this.bars.map(b => b.c == null ? { time: t(b) } : { time: t(b), open: b.o, high: b.h, low: b.l, close: b.c }));
    const line = k => this.bars.map(b => b[k] == null ? { time: t(b) } : { time: t(b), value: b[k] });
    for (const k of ['ma20', 'ma50', 'ma150', 'ma200']) this.ma[k].setData(line(k));
    this.ma.ma150.applyOptions({ visible: this.tf === 'D' });
    this.ma.ma200.applyOptions({ visible: this.tf === 'D' });
    this.ema.setData(line('ema'));
    this.ema.applyOptions({ visible: !!opts.showEma && this.tf === 'D' });
    this.vol?.setData(this.bars.map(b => b.rv == null ? { time: t(b) } : { time: t(b), value: b.rv,
      color: b.c >= b.o ? 'rgba(38,166,154,0.55)' : 'rgba(239,83,80,0.55)' }));
    const shadeData = this.bars.map(b => b.closed ? { time: t(b), value: 1 } : { time: t(b) });
    this.shade?.setData(shadeData);
    this.shade0.setData(shadeData);
    this.idx?.setData(this.bars.map(b => b.ix == null ? { time: t(b) } : { time: t(b), open: b.ixo, high: b.ixh, low: b.ixl, close: b.ix }));
    this.ma21?.setData(line('ixma'));
    this.lastTf = this.tf;

    const n = this.bars.length;
    if (!prev || prevTf !== this.tf || opts.reset) {
      ts.setVisibleLogicalRange({ from: n - DEFAULT_BARS[this.tf], to: n - 1 + 3 });
    } else if (upto > prevUpto && prev.to >= prevN - 1.5) {
      const shift = n - prevN;
      ts.setVisibleLogicalRange({ from: prev.from + shift, to: prev.to + shift });
    } else {
      ts.setVisibleLogicalRange(prev);
    }
    this.showLegend(null);
    this.drawOverlay();
  }

  dailyBars(st, upto) {
    const x = this.g.raw.index, out = [];
    const v = a => (Number.isNaN(a) ? null : a);
    for (let i = 0; i <= upto; i++) {
      const has = !Number.isNaN(st.c[i]);
      out.push({ i, o: has ? st.o[i] : null, h: has ? st.h[i] : null, l: has ? st.l[i] : null, c: has ? st.c[i] : null,
                 rv: has ? v(st.rv[i]) : null, ma20: v(st.ma20[i]), ma50: v(st.ma50[i]), ma150: v(st.ma150[i]),
                 ma200: v(st.ma200[i]), ema: v(st.ema[i]), ...indexBar(x, i, i), ixma: x.ma21[i], closed: !x.hold[i] });
    }
    return out;
  }

  weeklyBarsOf(st, upto) {
    const x = this.g.raw.index, wk = this.g.raw.wk, ws = this.weekStart();
    const wb = new Map(weeklyBars(st, wk, upto).map(b => [b.w, b]));
    const weeks = [];
    for (let i = 0; i <= upto; i++) {
      if (!weeks.length || weeks[weeks.length - 1].w !== wk[i]) weeks.push({ w: wk[i], i: ws.get(wk[i]), first: i, last: i, closed: false });
      const w = weeks[weeks.length - 1];
      w.last = i;
      if (!x.hold[i]) w.closed = true;
    }
    const closes = weeks.map(w => (wb.get(w.w) ? wb.get(w.w).c : NaN));
    const filled = closes.filter(c => !Number.isNaN(c));
    const m10 = smaOf(filled, 10), m40 = smaOf(filled, 40);
    let k = 0;
    return weeks.map(w => {
      const b = wb.get(w.w);
      const out = { i: w.i, ...indexBar(x, w.first, w.last), ixma: x.ma21[w.last], closed: w.closed, o: null, h: null, l: null, c: null, rv: null };
      if (b) {
        Object.assign(out, { o: b.o, h: b.h, l: b.l, c: b.c, rv: Number.isNaN(b.rv) ? null : b.rv,
                             ma20: Number.isNaN(m10[k]) ? null : m10[k], ma50: Number.isNaN(m40[k]) ? null : m40[k] });
        k++;
      }
      return out;
    });
  }

  showLegend(i) {
    if (!this.st) return;
    let b = this.bars[this.bars.length - 1];
    if (i != null) b = this.bars.find(x => x.i === i) || [...this.bars].reverse().find(x => x.i <= i) || b;
    const k = this.bars.indexOf(b);
    const p = this.bars.slice(0, k).reverse().find(x => x.c != null);
    const chg = b.c != null && p ? (b.c / p.c - 1) * 100 : null;
    const mas = this.tf === 'D'
      ? [['MA20', 'ma20'], ['MA50', 'ma50'], ['MA150', 'ma150'], ['MA200', 'ma200']]
      : [['MA10w', 'ma20'], ['MA40w', 'ma50']];
    const emaOn = this.ema.options().visible;
    this.legend.innerHTML = `
      <div><b>${this.st.t}</b> <span class="mute">${this.tf === 'D' ? '1D' : '1W'} · ${this.g.label(b.i)}</span>
        ${b.c == null ? '<span class="mute">no trade</span>' :
        `O <b>${px(b.o)}</b> H <b>${px(b.h)}</b> L <b>${px(b.l)}</b> C <b>${px(b.c)}</b> <span class="${cls(chg)}">${pct(chg)}</span>`}</div>
      <div>${mas.map(([n, key]) => `<span style="color:${COLORS[key]}">${n} ${px(b[key])}</span>`).join(' ')}
        ${emaOn ? `<span style="color:${COLORS.ema}">EMA${this.g.rules.phase2_ema} ${px(b.ema)}</span>` : ''}
        ${b.rv != null ? `<span class="mute">RelVol ${num(b.rv, 1)}×</span>` : ''}</div>
      <div class="ixleg"><span>Midcap ${num(b.ix, 1)}</span>${k > 0 ? ` <span class="${cls(b.ix - this.bars[k - 1].ix)}">${pct((b.ix / this.bars[k - 1].ix - 1) * 100)}</span>` : ''}
        <span class="mute">H ${num(b.ixh, 1)} L ${num(b.ixl, 1)}</span> <span style="color:${COLORS.ma21}">21-DMA ${num(b.ixma, 1)}</span>
        ${b.closed ? '<span class="down">below</span>' : ''}</div>`;
  }

  setTf(tf) { this.tf = tf; }
  zoom(f) {
    const ts = this.chart.timeScale(), r = ts.getVisibleLogicalRange();
    if (!r) return;
    const span = Math.max(10, Math.min(this.bars.length + 20, (r.to - r.from) * f));
    ts.setVisibleLogicalRange({ from: r.to - span, to: r.to });
  }
  fit() { this.chart.timeScale().fitContent(); }
  destroy() { this.chart.remove(); }
}
