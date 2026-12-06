// The play screen: charts, v3's list, the gates, the order ticket, the tabs and v3's exit prompts.
import { MainChart, LineStyle } from './chart.js';
import { renderCards, move, secChip } from './cards.js';
import { Ticket } from './ticket.js';
import { renderTab, tabCounts } from './tabs.js';
import { Book, newState } from '../engine.js';
import { NOTES } from '../rules.js';
import { store } from '../store.js';
import { px, inr, pct, num, cls, esc, signed } from '../fmt.js';
import { listCounts, WEEK } from '../sectors.js';
import { levelWords } from '../sizing.js';

// Parts of the screen the View menu can hide: setting → [label, note]
const VIEW = {
  showStats: ['Heat, size, slots, NIFTY', 'in the top bar'],
  showGate: ['Gate bar', 'comes back by itself when a gate shuts'],
  showSec: ['Sector strip', ''],
  showQuote: ['Quote line', 'price, change, volume'],
  showHint: ['Chart tips', ''],
  showVol: ['Volume pane', ''],
  showIdx: ['Midcap pane', ''],
  panelOn: ['Positions panel', 'positions, orders, log'],
  showList: ['Stock list', 'the order ticket still opens'],
};

const SEC_TOP = 5;
const promptKey = x => (x.k === 'gate' ? 'gate' : x.t);

export class Terminal {
  constructor(app, game) {
    this.app = app;
    this.g = game;
    const saved = store.game(game.id) || { status: 'play', tf: 'D' };
    // games saved before orders existed carry only a day number
    this.book = new Book(game, saved.book || newState(game, { day: saved.day || 0, model: store.settings().model }));
    this.sel = saved.sel;
    this.tab = 'pos';
    app.innerHTML = TEMPLATE;
    this.$ = s => app.querySelector(s);
    this.chart = new MainChart(this.$('#tChart'), this.$('#tLegend'), game);
    this.chart.setTf(saved.tf || 'D');
    this.ticket = new Ticket(this.$('#tTicket'), this);
    this.wire();
    this.applyView();
    this.save();
    this.draw(true);
  }

  wire() {
    const $ = this.$;
    $('#tNext').onclick = () => this.next();
    $('#zIn').onclick = () => this.chart.zoom(0.7);
    $('#zOut').onclick = () => this.chart.zoom(1 / 0.7);
    $('#zFit').onclick = () => this.chart.fit();
    $('#tfBox').onclick = e => {
      const b = e.target.closest('[data-tf]');
      if (!b || b.dataset.tf === this.chart.tf) return;
      this.chart.setTf(b.dataset.tf);
      this.save();
      this.draw();
    };
    $('#tList').onclick = e => {
      const buy = e.target.closest('[data-buy]');
      if (buy) { this.select(buy.dataset.buy); return this.openTicket(buy.dataset.buy, 'buy'); }
      const c = e.target.closest('.card');
      if (c) this.select(c.dataset.t);
    };
    $('#tQbtn').onclick = e => {
      const b = e.target.closest('[data-qside]');
      if (b) this.openTicket(this.sel, b.dataset.qside);
    };
    $('#paneBox').onclick = e => {
      const b = e.target.closest('[data-pane]');
      if (!b) return;
      const k = b.dataset.pane === 'vol' ? 'showVol' : 'showIdx';
      store.setSetting(k, !this.view()[k]);
      this.applyView();
    };
    $('#tFold').onclick = () => {
      store.setSetting('panel', this.view().panel === 'closed' ? 'open' : 'closed');
      this.applyView();
    };
    $('#tTabs').onclick = e => {
      const tb = e.target.closest('[data-tab]');
      if (tb) {
        this.tab = tb.dataset.tab;
        if (this.view().panel === 'closed') { store.setSetting('panel', 'open'); this.applyView(); }
        return this.drawTabs();
      }
      const sell = e.target.closest('[data-sell]');
      if (sell) { this.select(sell.dataset.sell); return this.openTicket(sell.dataset.sell, 'sell'); }
      const cn = e.target.closest('[data-cancel]');
      if (cn) { this.book.cancel(+cn.dataset.cancel); this.toast([{ k: 'note', text: `Order #${cn.dataset.cancel} cancelled` }]); return this.after(); }
      const row = e.target.closest('tr[data-t]');
      if (row && this.g.byT.has(row.dataset.t)) this.select(row.dataset.t);
    };
    $('#tPrompts').onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.sellall != null) return this.sellAllAtClose();
      if (b.dataset.p2all != null) return this.sellAtClose(this.book.prompts().filter(x => x.k === 'p2').map(x => x.t));
      if (b.dataset.p2) return this.placeOrder({ t: b.dataset.p2, side: 'sell', type: 'close', qty: this.book.s.pos[b.dataset.p2].qty });
      if (b.dataset.show) return this.select(b.dataset.show);
      if (b.dataset.plist != null) { this.pOpen = !this.pOpen; return this.drawPrompts(); }
      if (b.dataset.hide != null) {
        const keys = b.dataset.hide ? b.dataset.hide.split(',') : this.book.prompts().map(promptKey);
        for (const k of keys) this.hidden().add(k);
        return this.drawPrompts();
      }
    };
    $('#tPHid').onclick = () => { this.hidden().clear(); this.pOpen = false; this.drawPrompts(); };
    $('#tSec').onclick = () => this.sectorTable();
    $('#tMenu').onclick = () => $('#tMenuBox').classList.toggle('open');
    $('#tMenuBox').onclick = e => {
      const b = e.target.closest('[data-go]');
      if (!b) return;
      $('#tMenuBox').classList.remove('open');
      if (b.dataset.go === 'forget') document.dispatchEvent(new CustomEvent('ts:forget'));
      else location.hash = b.dataset.go;
    };
    $('#tHelp').onclick = () => (location.hash = '#help');
    // View: hide or show parts of the screen (kept per device)
    $('#tView').onclick = () => { $('#tViewBox').classList.toggle('open'); this.drawViewMenu(); };
    $('#tViewBox').onclick = e => {
      const r = e.target.closest('[data-view]');
      if (r) { this.setView(r.dataset.view, !this.view()[r.dataset.view]); return this.drawViewMenu(); }
      if (e.target.closest('[data-viewall]')) { for (const k of Object.keys(VIEW)) this.setView(k, true); this.drawViewMenu(); }
    };
    // the small × / ▸ on a panel hides it; the slim List tab brings the list back
    $('.term').addEventListener('click', e => {
      const h = e.target.closest('[data-hide]');
      if (!h) return;
      e.stopPropagation();
      this.setView(h.dataset.hide, h.dataset.show === '1');
    }, true);
    this.onKey = e => {
      if (e.target.closest && e.target.closest('input,textarea,select')) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); this.next(); }
      else if (e.key === '+' || e.key === '=') this.chart.zoom(0.7);
      else if (e.key === '-') this.chart.zoom(1 / 0.7);
      else if (e.key === 'f' || e.key === 'F') this.chart.fit();
      else if (e.key === 'b' || e.key === 'B') this.openTicket(this.sel, 'buy');
      else if ((e.key === 's' || e.key === 'S') && this.book.s.pos[this.sel]) this.openTicket(this.sel, 'sell');
      else if (e.key === 'Escape') { this.$('#tMenuBox').classList.remove('open'); this.$('#tViewBox').classList.remove('open'); this.closeTicket(); }
    };
    document.addEventListener('keydown', this.onKey);
  }

  // Screen layout choices, kept per device. With no choice yet, a short screen starts with the
  // bottom panel folded so the chart gets the room.
  view() {
    const s = store.settings();
    const v = { panel: s.panel || (innerHeight < 700 ? 'closed' : 'open') };
    for (const k of Object.keys(VIEW)) v[k] = k === 'panelOn' ? v.panel !== 'closed' : s[k] !== false;
    return v;
  }

  setView(k, on) {
    if (k === 'panelOn') store.setSetting('panel', on ? 'open' : 'closed');
    else store.setSetting(k, on);
    this.applyView();
  }

  drawViewMenu() {
    const v = this.view();
    this.$('#tViewBox').innerHTML = `<div class="vh">Show on screen</div>` + Object.entries(VIEW).map(([k, [label, note]]) =>
      `<button data-view="${k}" class="${v[k] ? 'on' : ''}"><span class="ck">${v[k] ? '✓' : ''}</span>${label}${note ? `<small>${note}</small>` : ''}</button>`).join('')
      + `<button data-viewall class="all">Show everything</button>`;
  }

  applyView() {
    const v = this.view(), $ = this.$;
    this.chart.setPanes({ vol: v.showVol, idx: v.showIdx });
    $('#paneBox [data-pane="vol"]').classList.toggle('on', v.showVol);
    $('#paneBox [data-pane="idx"]').classList.toggle('on', v.showIdx);
    $('#tTabs').classList.toggle('folded', v.panel === 'closed');
    const term = $('.term');
    term.classList.toggle('hide-gate', !v.showGate);
    term.classList.toggle('hide-sec', !v.showSec);
    term.classList.toggle('hide-quote', !v.showQuote);
    term.classList.toggle('hide-hint', !v.showHint);
    term.classList.toggle('hide-list', !v.showList);
    term.classList.toggle('hide-stats', !v.showStats);
    if ($('#tViewBox').classList.contains('open')) this.drawViewMenu();
    $('#tFold').textContent = v.panel === 'closed' ? '▴ Show' : '▾ Hide';
    $('#tFold').title = v.panel === 'closed' ? 'Show the positions panel' : 'Hide this panel to give the chart more room';
  }

  // ─── actions ─────────────────────────────────────────────────────────────
  select(t) {
    this.sel = t;
    this.save();
    this.draw();
  }

  openTicket(t, side) {
    if (this.book.s.done || !t) return;
    this.ticket.open(t, side);
  }
  closeTicket() { this.ticket.close(); }

  placeOrder(o) {
    const r = this.book.place(o);
    this.toast(r.ev);
    if (r.ok) this.closeTicket();
    else this.ticket.render();
    this.after();
  }

  sellAllAtClose() { this.sellAtClose(this.book.positions().map(p => p.t)); }

  sellAtClose(ts) {
    const ev = [];
    for (const t of ts) {
      const p = this.book.s.pos[t];
      if (p) ev.push(...this.book.place({ t, side: 'sell', type: 'close', qty: p.qty }).ev);
    }
    this.toast(ev);
    this.after();
  }

  // Exit prompts closed with × stay closed for the rest of that day only; the Exits button in the
  // chart bar brings them back. Closing one changes nothing in the rules: an exit not taken is still
  // logged as a break.
  hidden() {
    if (this.pHide?.i !== this.book.i) { this.pHide = { i: this.book.i, keys: new Set() }; this.pOpen = false; }
    return this.pHide.keys;
  }

  changeStop(t, price) {
    const r = this.book.setStop(t, price);
    if (!r.ok) return this.toast([{ k: 'reject', text: r.why }]);
    this.toast([{ k: 'note', text: price == null ? `${t}: stop removed` : `${t}: stop now ${px(price)}` }, ...r.ev]);
    this.after();
  }

  changeTarget(t, price) {
    const r = this.book.setTarget(t, price);
    if (!r.ok) return this.toast([{ k: 'reject', text: r.why }]);
    this.toast([{ k: 'note', text: price == null ? `${t}: target removed` : `${t}: target now ${px(price)}` }]);
    this.after();
  }

  after() {
    this.save();
    this.draw();
    if (this.ticket.isOpen()) this.ticket.render();
  }

  save() {
    const old = store.game(this.g.id) || {};
    store.setGame(this.g.id, { ...old, day: this.book.d, sel: this.sel, tf: this.chart.tf,
                               status: this.book.s.done ? 'done' : 'play', book: this.book.s });
  }

  next() {
    if (this.book.s.done) { location.hash = '#report/' + this.g.id; return; }
    if (this.book.d >= this.g.play - 1) return this.confirmFinish();
    this.closeTicket();
    const ev = this.book.advance();
    this.toast(ev.filter(x => x.k !== 'placed'));
    this.after();
  }

  confirmFinish() {
    const n = this.book.positions().length;
    this.modal(`<h2>Finish the game</h2>
      <p>This is day ${this.g.play}, the last day.${n ? ` Your ${n} open position${n > 1 ? 's are' : ' is'} sold at today's close (a time exit).` : ''}</p>
      <div class="actions"><button class="primary" data-finish>Finish</button><button class="btn" data-close>Not yet</button></div>`);
  }

  summary() {
    const s = this.book.s, cap = this.g.rules.capital, nav = this.book.nav();
    const tr = s.trades, wins = tr.filter(t => t.net > 0).length;
    const clean = tr.filter(t => !t.breaks.length), dirty = tr.filter(t => t.breaks.length);
    const avg = a => (a.length ? a.reduce((x, t) => x + (t.r ?? 0), 0) / a.length : NaN);
    const nb = s.breaks.filter(b => !NOTES.has(b.rule)).length;
    this.modal(`<h2>Game ${parseInt(this.g.id.slice(1), 10)} finished</h2>
      <table class="tk-info sum"><tr><td>Final NAV</td><td><b>${inr(nav)}</b> <span class="${cls(nav - cap)}">${pct((nav / cap - 1) * 100)}</span></td></tr>
        <tr><td>Trades</td><td>${tr.length} · won ${wins} (${tr.length ? Math.round(wins / tr.length * 100) : 0}%)</td></tr>
        <tr><td>Clean trades</td><td>${clean.length} · avg ${num(avg(clean), 2)}R</td></tr>
        <tr><td>Rule-break trades</td><td>${dirty.length} · avg ${num(avg(dirty), 2)}R</td></tr>
        <tr><td>Rule breaks logged</td><td>${nb}</td></tr>
        <tr><td>Charges paid</td><td>${inr(tr.reduce((a, t) => a + t.charges, 0))}</td></tr></table>
      <p class="mute">The report card puts you next to v3's own book on these same days, and reveals the real names and dates.</p>
      <div class="actions"><button class="primary" data-go="#report/${this.g.id}">See the report card</button><button class="btn" data-close>Look at the chart</button></div>`);
  }

  modal(html) {
    const box = this.$('#tModal');
    box.innerHTML = `<div class="modal">${html}</div>`;
    box.classList.add('open');
    box.onclick = e => {
      if (e.target.closest('[data-close]') || e.target === box) box.classList.remove('open');
      if (e.target.closest('[data-finish]')) {
        box.classList.remove('open');
        this.toast(this.book.finish());
        this.after();
        this.summary();
      }
      const b = e.target.closest('[data-go]');
      if (b) location.hash = b.dataset.go;
    };
  }

  toast(events) {
    const box = this.$('#tToasts');
    for (const e of events) {
      const d = document.createElement('div');
      d.className = 'toast ' + (e.k || 'note');
      d.textContent = e.text;
      box.appendChild(d);
      setTimeout(() => d.classList.add('out'), e.k === 'break' || e.k === 'reject' ? 6500 : 4000);
      setTimeout(() => d.remove(), e.k === 'break' || e.k === 'reject' ? 7000 : 4500);
    }
    while (box.children.length > 6) box.firstChild.remove();
  }

  // ─── drawing ─────────────────────────────────────────────────────────────
  draw(first = false) {
    const g = this.g, bk = this.book, i = bk.i, $ = this.$;
    const list = g.list(bk.d);
    if (!this.sel || !g.byT.has(this.sel)) this.sel = list.length ? list[0].t : g.raw.stocks[0].t;
    const st = g.stock(this.sel);
    const gate = g.gate(i), nf = g.nifty(i), p = g.rules;
    const nav = bk.nav(), heat = bk.heat();

    $('#tGame').textContent = `Game ${parseInt(g.id.slice(1), 10)}`;
    $('#tDay').innerHTML = `Day <b>${bk.d + 1}</b>/${g.play} <span class="mute">${g.label(i)}</span>`;
    $('#tNav').innerHTML = `${inr(nav)} <span class="${cls(nav - p.capital)}">${pct((nav / p.capital - 1) * 100)}</span>`;
    $('#tCash').textContent = inr(bk.available());
    const lv = bk.level(), lw = levelWords(lv);
    $('#tHeat').innerHTML = `<span class="${heat > lv.heatCap + 1 ? 'down' : ''}">${num(heat / lv.base * 100, 1)}%</span> / ${num(p.heat_cap_pct, 1)}%`;
    const sz = $('#tSize');
    sz.innerHTML = `<span class="${lv.mult < 0.999 ? 'warn' : ''}">${lw.name}</span> <span class="mute">${num(p.risk_pct * lv.mult, 2)}%</span>`;
    sz.parentElement.title = `v3's size today: each new trade risks ${num(p.risk_pct * lv.mult, 2)}% of capital (${inr(lv.base)}: start capital plus closed results).`
      + (lw.why.length ? ` Smaller because ${lw.why.join('; ')}.` : ' Full size: no recent losses pulling it down.');
    $('#tSlots').innerHTML = `<span class="${bk.positions().length > p.slots ? 'down' : ''}">${bk.positions().length}</span> / ${p.slots}`;
    $('#tNifty').innerHTML = `NIFTY <span class="mute">(rb)</span> ${num(nf.v, 1)} <span class="${cls(nf.chg)}">${pct(nf.chg)}</span>`;

    const gap = (gate.c / gate.ma - 1) * 100;
    const term = $('.term');
    term.classList.toggle('gate-closed', !gate.hold);
    term.classList.toggle('buys-off', gate.hold && !gate.buys);
    $('#pHold').className = 'pill ' + (gate.hold ? 'ok' : 'bad');
    $('#pHold').textContent = gate.hold ? 'HOLD GATE ✓' : 'HOLD GATE ✗';
    $('#pBuys').className = 'pill ' + (gate.buys ? 'ok' : 'bad');
    $('#pBuys').textContent = gate.buys ? 'NEW BUYS ✓' : 'NEW BUYS ✗';
    $('#gMsg').innerHTML = !gate.hold
      ? `<b>Midcap closed below its 21-day average.</b> v3 sells everything at this close and buys nothing.`
      : !gate.buys
        ? `<b>New buys off:</b> the Super Indicator is not bullish. v3 keeps what it holds and buys nothing new.`
        : `Midcap above its 21-day average · new buys allowed.`;
    $('#gIdx').innerHTML = `Midcap ${num(gate.c, 1)} · 21-DMA ${num(gate.ma, 1)} <span class="${cls(gap)}">${pct(gap, 1)}</span>`;
    this.drawSectorBar(i);

    this.drawPrompts();
    this.drawQuote(st, i);
    renderCards($('#tList'), $('#tListHead'), g, bk.d, this.sel, bk);
    this.chart.overlay = this.overlayFor(this.sel);
    this.chart.onStopDrag = bk.s.pos[this.sel] && !bk.s.done ? price => this.changeStop(this.sel, price) : null;
    const pos = bk.s.pos[this.sel];
    this.chart.render(st, i, { reset: first, showEma: !!pos && pos.phase === 2 });
    $('#tfBox').querySelectorAll('[data-tf]').forEach(x => x.classList.toggle('on', x.dataset.tf === this.chart.tf));
    $('#fDay').innerHTML = `Day ${bk.d + 1} of ${g.play}` + (bk.d >= g.play - 1 ? ' · <b>last day</b>' : '') + (bk.s.done ? ' · <b>finished</b>' : '');
    $('#tNext').textContent = bk.s.done ? 'Report card' : bk.d >= g.play - 1 ? 'Finish game' : 'Next day ▶';
    this.drawTabs();
  }

  overlayFor(t) {
    const bk = this.book, p = bk.s.pos[t], lines = [];
    if (p) {
      const ltp = bk.lastClose(t);
      lines.push({ price: p.avg, color: '#4184f3', title: `BUY ${p.qty.toLocaleString('en-IN')} @ ${px(p.avg)} ${signed((ltp - p.avg) * p.qty, 0)}` });
      if (p.stop != null) lines.push({ kind: 'stop', price: p.stop, color: '#ef5350', title: `SL ${px(p.stop)} · ${inr(-(p.avg - p.stop) * p.qty)}` });
      if (p.target != null) lines.push({ price: p.target, color: '#26a69a', title: `TGT ${px(p.target)}` });
    }
    for (const o of bk.openOrders().filter(x => x.t === t)) {
      const price = o.type === 'limit' ? o.limit : o.type === 'slm' ? o.trigger : null;
      if (price != null) lines.push({ price, color: '#f5a623', style: LineStyle.Dashed, title: `${o.side.toUpperCase()} ${o.type === 'limit' ? 'LMT' : 'SL-M'} #${o.id}` });
    }
    return { lines, fills: bk.s.fills.filter(f => f.t === t) };
  }

  // Top sectors under the gate bar: rank, name and the week's move in rank.
  drawSectorBar(i) {
    const box = this.$('#tSec'), all = this.g.sectors(i);
    if (!all.length) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    const top = all.slice(0, SEC_TOP);
    box.innerHTML = `<span class="lab">TOP SECTORS</span>` + top.map(r =>
      `<span class="sec"><b>${r.rank}</b> ${esc(r.g)}${move(r.chg)}</span>`).join('') +
      `<span class="sp"></span><button class="link" data-secall>All ${all.length} ▸</button>` +
      `<button class="x" data-hide="showSec" title="Hide the sector strip (View menu brings it back)">×</button>`;
  }

  sectorTable() {
    const g = this.g, bk = this.book, i = bk.i, all = g.sectors(i);
    const onList = listCounts(g, bk.d);
    const held = new Map();
    for (const p of bk.positions()) {
      const x = g.byT.get(p.t)?.grp;
      if (x) held.set(x, (held.get(x) || 0) + 1);
    }
    const selG = g.byT.get(this.sel)?.grp;
    this.modal(`<h2>Sector strength <span class="mute small">${g.label(i)}</span></h2>
      <p class="mute small">Median return of each sector's traded stocks over 20 and 60 days, minus the Midcap's return over the same days.
        Ranked on the average of the two. Week = places moved since ${WEEK} sessions ago.</p>
      <div class="sectab"><table class="grid-t">
        <thead><tr><th>#</th><th>Sector</th><th>Week</th><th>20d vs Midcap</th><th>60d vs Midcap</th><th>Stocks</th><th>On list</th><th>Held</th></tr></thead>
        <tbody>${all.map(r => `<tr class="${r.g === selG ? 'sel' : ''}">
          <td>${r.rank}</td><td>${esc(r.g)}</td><td>${r.chg == null ? '<span class="mute">new</span>' : move(r.chg, true)}</td>
          <td class="${cls(r.r20)}">${signed(r.r20, 1)}%</td><td class="${cls(r.r60)}">${signed(r.r60, 1)}%</td>
          <td>${r.n}</td><td>${onList.get(r.g) || ''}</td><td>${held.get(r.g) || ''}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="actions"><button class="btn" data-close>Close</button></div>`);
  }

  drawPrompts() {
    const bk = this.book, box = this.$('#tPrompts');
    if (bk.s.done) { box.innerHTML = ''; this.$('#tPHid').hidden = true; return; }
    const all = bk.prompts(), ema = this.g.rules.phase2_ema, hid = this.hidden();
    const pr = all.filter(x => !hid.has(promptKey(x)));
    const nHid = all.length - pr.length;
    const hb = this.$('#tPHid');
    hb.hidden = !nHid;
    hb.textContent = `⚑ Exits (${nHid})`;
    const x_ = keys => `<button class="x" data-hide="${esc(keys)}" title="Close for today (the Exits button brings it back)">×</button>`;
    const rows = [];
    const gate = pr.find(x => x.k === 'gate');
    if (gate) {
      const n = bk.positions().length;
      rows.push(`<div class="prompt red"><span><b>Gate closed:</b> v3 sells all ${n} position${n > 1 ? 's' : ''} at this close.</span>
        <button class="primary sellall" data-sellall>Sell all at close</button>${x_('gate')}</div>`);
    }
    const p2 = pr.filter(x => x.k === 'p2');
    const one = x => `<div class="prompt amber"><span><b>${esc(x.t)}</b> in Phase 2 closed below its ${ema}-day EMA: v3 sells it at this close.</span>
        <button class="btn" data-show="${esc(x.t)}">Chart</button><button class="primary sellall" data-p2="${esc(x.t)}">Sell at close</button>${x_(promptKey(x))}</div>`;
    if (p2.length === 1) rows.push(one(p2[0]));
    else if (p2.length > 1) {
      // several exits on one day: one summary row, the list only on request
      const keys = p2.map(promptKey).join(',');
      rows.push(`<div class="prompt amber sum"><span><b>${p2.length} positions</b> in Phase 2 closed below their ${ema}-day EMA: v3 sells them at this close.
          ${this.pOpen ? '' : `<span class="mute">${p2.map(x => esc(x.t)).join(', ')}</span>`}</span>
        <button class="btn" data-plist>${this.pOpen ? 'Hide list ▴' : 'List ▾'}</button>
        <button class="primary sellall" data-p2all>Sell all ${p2.length} at close</button>${x_(keys)}</div>`);
      if (this.pOpen) rows.push(`<div class="plist">${p2.map(one).join('')}</div>`);
    }
    box.innerHTML = rows.join('');
  }

  drawQuote(st, i) {
    const has = !Number.isNaN(st.c[i]);
    let k = i;
    while (k > 0 && Number.isNaN(st.c[k])) k--;
    const c = st.c[k], prev = st.prev[k];
    const fromHi = (c / st.hi52[k] - 1) * 100;
    const held = this.book.s.pos[st.t];
    const done = this.book.s.done;
    this.$('#tQuote').innerHTML = `
      <span class="sym">${esc(st.t)}</span><span class="mute">${esc(st.sector)}${st.size ? ' · ' + esc(st.size) : ''}</span>${secChip(this.g, st.t, i, st.sector)}
      <span class="ltp">${px(c)}</span><span class="${cls(c - prev)}">${signed(c - prev)} (${pct((c / prev - 1) * 100)})</span>
      ${has ? '' : '<span class="warn">no trade today</span>'}
      <span class="kv">O <b>${px(st.o[k])}</b> H <b>${px(st.h[k])}</b> L <b>${px(st.l[k])}</b></span>
      <span class="kv">Prev <b>${px(prev)}</b></span>
      <span class="kv">52W <b>${px(st.hi52[k])}</b> / <b>${px(st.lo52[k])}</b> <span class="${cls(fromHi)}">${pct(fromHi, 1)} from high</span></span>
      <span class="kv" title="RelVol ${Number.isNaN(st.rv[k]) ? '—' : num(st.rv[k], 1) + '×'}">ATR <b>${px(st.atr[k])}</b> <span class="mute">(${num(st.atr[k] / c * 100, 1)}%)</span></span>`;
    this.$('#tQbtn').innerHTML = `<button class="qbuy" data-qside="buy" ${done ? 'disabled' : ''}>BUY</button>
      <button class="qsell" data-qside="sell" ${held && !done ? '' : 'disabled'}>SELL</button>`;
  }

  drawTabs() {
    const $ = this.$, n = tabCounts(this.book);
    $('#tTabs').querySelectorAll('[data-tab]').forEach(x => {
      x.classList.toggle('on', x.dataset.tab === this.tab);
      const c = n[x.dataset.tab];
      x.querySelector('i').textContent = c ? ` (${c})` : '';
      x.classList.toggle('alert', x.dataset.tab === 'brk' && c > 0);
    });
    $('#tTabBody').innerHTML = renderTab(this.tab, this.book, this.g);
  }

  destroy() {
    document.removeEventListener('keydown', this.onKey);
    this.chart.destroy();
  }
}

const TEMPLATE = `
<div class="term">
  <header class="top">
    <div class="row1">
      <b id="tGame"></b><span id="tDay"></span>
      <span class="kv">NAV <b id="tNav"></b></span>
      <span class="kv">Cash <b id="tCash"></b></span>
      <span class="kv st">Heat <b id="tHeat"></b></span>
      <span class="kv st">Size <b id="tSize"></b></span>
      <span class="kv st">Slots <b id="tSlots"></b></span>
      <span class="kv st" id="tNifty"></span>
      <span class="sp"></span>
      <span class="ticons">
      <div class="menuwrap"><button class="icon" id="tView" title="Show or hide parts of the screen">◫</button>
        <div class="menu view" id="tViewBox"></div></div>
      <button class="icon" id="tHelp" title="How to play">?</button>
      <div class="menuwrap"><button class="icon" id="tMenu" title="Menu">≡</button>
        <div class="menu" id="tMenuBox">
          <button data-go="#games">Games</button><button data-go="#journal">Journal</button><button data-go="#settings">Settings</button><button data-go="#help">How to play</button>
        </div></div>
      </span>
    </div>
    <div class="gate"><span id="pHold" class="pill"></span><span id="pBuys" class="pill"></span><span id="gMsg"></span>
      <span class="sp"></span><span id="gIdx" class="mute"></span>
      <button class="x" data-hide="showGate" title="Hide this bar while the gates are open (it comes back when one shuts)">×</button></div>
    <div class="secbar" id="tSec" title="Sector strength vs the Midcap · tap for all sectors"></div>
  </header>
  <section class="left">
    <div class="quote" id="tQuote"></div>
    <div class="chartbar">
      <span class="seg" id="tfBox"><button data-tf="D">1D</button><button data-tf="W">1W</button></span>
      <span class="seg"><button id="zIn" title="Zoom in (+)">+</button><button id="zOut" title="Zoom out (−)">−</button><button id="zFit" title="Show all (F)">Fit</button></span>
      <span class="seg" id="paneBox"><button data-pane="vol" title="Show or hide the relative-volume pane">Vol</button><button data-pane="idx" title="Show or hide the Midcap pane">Midcap</button></span>
      <span class="mute small hint">drag to scroll · wheel or pinch to zoom · drag the red stop line to move it · red shading = Midcap below its 21-day average</span>
      <button class="pbtn" id="tPHid" hidden title="Show the exit prompts closed today"></button>
      <span class="qbtns" id="tQbtn"></span>
    </div>
    <div class="chartwrap"><div id="tChart"></div><div class="legend" id="tLegend"></div></div>
    <div id="tPrompts" class="prompts"></div>
    <div class="tabs" id="tTabs">
      <div class="tabbar"><button data-tab="pos">Positions<i></i></button><button data-tab="ord">Orders<i></i></button><button data-tab="log">Trade log<i></i></button><button data-tab="brk">Rule breaks<i></i></button><span class="sp"></span><button class="fold" id="tFold"></button></div>
      <div class="tabbody" id="tTabBody"></div>
    </div>
  </section>
  <aside class="right"><div class="lhwrap"><div class="listhead" id="tListHead"></div><button class="icon lfold" data-hide="showList" title="Hide the list to give the chart more room">▸</button></div>
    <div class="cards" id="tList"></div>
    <button class="listtab" data-hide="showList" data-show="1" title="Show v3's list">◂ <span>LIST</span></button>
    <div class="ticket" id="tTicket"></div></aside>
  <footer class="foot"><span id="fDay"></span><span class="sp"></span><span class="mute small">→ next day · B buy · S sell</span>
    <button class="primary" id="tNext">Next day ▶</button></footer>
  <div class="toasts" id="tToasts"></div>
  <div class="overlay" id="tModal"></div>
</div>`;
