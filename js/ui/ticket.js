// Order ticket: slides over the list. Buy (blue) and Sell (orange), like Kite.
import { charges, typeName } from '../engine.js';
import { BREAK, v3Qty } from '../rules.js';
import { levelWords } from '../sizing.js';
import { px, inr, num, esc } from '../fmt.js';

const TYPES = [['close', 'At close'], ['market', 'Market'], ['limit', 'Limit'], ['slm', 'SL-M']];

export class Ticket {
  constructor(el, term) {
    this.el = el;
    this.term = term;
  }

  get book() { return this.term.book; }
  get g() { return this.term.g; }

  open(t, side) {
    const b = this.book, ltp = b.lastClose(t), sg = b.suggest(t);
    const p = b.s.pos[t];
    this.f = { t, side, type: 'close', limit: ltp, trigger: Math.round(ltp * 1.01 / this.g.tick) * this.g.tick,
               stop: sg.stop, target: '', risk: Math.round(this.g.rules.risk_pct * this.book.level().mult * 1000) / 1000, qty: sg.qty, qtyTyped: false, valid: 'gtc',
               sellQty: p ? p.qty : 0, sellType: 'close' };
    this.f.trigger = Math.round(this.f.trigger * 100) / 100;
    this.el.classList.add('open');
    this.render();
  }

  close() { this.el.classList.remove('open'); this.f = null; }
  isOpen() { return !!this.f; }

  ref() {
    const f = this.f;
    return f.type === 'limit' ? +f.limit : f.type === 'slm' ? +f.trigger : this.book.lastClose(f.t);
  }

  autoQty() {
    const f = this.f, b = this.book, ref = this.ref(), stop = +f.stop;
    const lv = b.level();
    return v3Qty({ risk: lv.base * (+f.risk || 0) / 100, heatCap: lv.heatCap }, b.heat(),
                 b.available() / (f.type === 'market' ? 1.02 : 1), ref, stop);
  }

  render() {
    const f = this.f;
    if (!f) return;
    const b = this.book, st = this.g.stock(f.t), ltp = b.lastClose(f.t), p = b.s.pos[f.t], i = b.i;
    const sg = b.suggest(f.t);
    if (f.side === 'buy' && !f.qtyTyped) f.qty = this.autoQty();
    const head = `<div class="tk-head ${f.side}">
        <div class="tk-tabs"><button data-side="buy" class="${f.side === 'buy' ? 'on' : ''}">BUY</button>
          <button data-side="sell" class="${f.side === 'sell' ? 'on' : ''}" ${p ? '' : 'disabled'}>SELL</button></div>
        <div><b>${esc(f.t)}</b> <span class="mute">${esc(st.sector)}</span></div>
        <div>LTP <b>${px(ltp)}</b>${Number.isNaN(st.c[i]) ? ' <span class="warn">no trade today</span>' : ''}</div>
        <button class="icon tk-x" data-close title="Close">×</button></div>`;
    this.el.innerHTML = head + (f.side === 'buy' ? this.buyBody(ltp, sg) : this.sellBody(p, ltp));
    this.wire();
  }

  buyBody(ltp, sg) {
    const f = this.f, b = this.book, ref = this.ref(), stop = +f.stop, qty = +f.qty || 0;
    const per = ref - stop, risk = qty * per, lv = b.level(), base = lv.base;
    const value = qty * ref, ch = charges('buy', value, b.s.model).total;
    const heatAfter = b.heat() + Math.max(0, risk);
    const p = this.g.rules;
    const lvl = (x, cap) => (x > cap * 1.0001 ? 'bad' : x > cap * 0.9 ? 'warnc' : '');
    const valid = stop > 0 && stop < ref && qty > 0 && ref > 0;
    const warns = valid ? b.previewBuy(f.t, qty, ref, stop).map(([k, d]) => `<li>${BREAK[k]}: ${esc(d)}</li>`) : [];
    const label = !(stop > 0 && stop < ref) ? 'Set stop-loss first'
      : !(qty > 0) ? 'Set a quantity' : `BUY ${qty.toLocaleString('en-IN')} · ${typeName({ type: f.type, limit: f.limit, trigger: f.trigger }).toUpperCase()}`;
    return `<div class="tk-body">
      <div class="seg tk-type">${TYPES.map(([k, n]) => `<button data-type="${k}" class="${f.type === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="tk-note mute">${f.type === 'close' ? 'Fills at today\'s close, as v3 buys.' : f.type === 'market' ? 'Fills at the next open.' :
        f.type === 'limit' ? 'Fills when the price comes down to the limit.' : 'Fills when the price rises to the trigger (a breakout buy).'}</div>
      ${f.type === 'limit' ? field('Limit price', 'limit', f.limit) : ''}
      ${f.type === 'slm' ? field('Trigger', 'trigger', f.trigger) : ''}
      ${field('Stop-loss *', 'stop', f.stop, `<button class="lnk" data-v3stop>v3: ${num(sg.stopPct, 2)}% → ${px(sg.stop)}</button>`)}
      ${field('Target (optional)', 'target', f.target)}
      <div class="tk-row2">${field('Risk %', 'risk', f.risk)}${field('Qty', 'qty', f.qty, f.qtyTyped ? '<button class="lnk" data-auto>auto</button>' : '<span class="mute small">auto</span>')}</div>
      ${f.type === 'limit' || f.type === 'slm' ? `<div class="seg tk-valid"><button data-valid="gtc" class="${f.valid === 'gtc' ? 'on' : ''}">GTC</button><button data-valid="day" class="${f.valid === 'day' ? 'on' : ''}">Day</button></div>` : ''}
      <table class="tk-info">
        <tr><td>Price</td><td>${px(ref)}${f.type === 'market' ? ' <span class="mute">(LTP; +2% blocked)</span>' : ''}</td></tr>
        <tr><td>Value</td><td>${inr(value)}</td></tr>
        <tr><td>Charges (est.)</td><td>${inr(ch, 2)}</td></tr>
        <tr><td>Cash available</td><td>${inr(b.available())}</td></tr>
      </table>
      <div class="tk-risk">Risk <b class="${lvl(risk, lv.risk)}">${inr(risk)} (${num(risk / base * 100, 2)}%)</b>
        <span class="mute">v3 today ${num(lv.risk / base * 100, 2)}%${lv.mult < 0.999 ? ` (${levelWords(lv).name})` : ''}</span>
        · Heat after <b class="${lvl(heatAfter, lv.heatCap)}">${num(heatAfter / base * 100, 2)}% / ${num(p.heat_cap_pct, 1)}%</b></div>
      <div class="mute small">% of v3's capital base: start capital plus closed results, open profit not counted.</div>
      ${warns.length ? `<ul class="tk-warn">${warns.join('')}</ul><div class="mute small">You can still place it; each one is logged as a rule break.</div>` : ''}
      <div class="tk-go"><button class="primary buy-go" data-go ${valid ? '' : 'disabled'}>${label}</button></div>
    </div>`;
  }

  sellBody(p, ltp) {
    const f = this.f;
    if (!p) return `<div class="tk-body"><p class="mute">You do not hold ${esc(f.t)}.</p></div>`;
    const q = +f.sellQty || 0;
    return `<div class="tk-body">
      <div class="seg tk-stype"><button data-stype="close" class="${f.sellType === 'close' ? 'on' : ''}">At close</button>
        <button data-stype="market" class="${f.sellType === 'market' ? 'on' : ''}">Market (next open)</button></div>
      <div class="tk-pcts">${[25, 50, 100].map(k => `<button class="btn" data-pct="${k}">${k}%</button>`).join('')}</div>
      ${field(`Qty (hold ${p.qty.toLocaleString('en-IN')})`, 'sellQty', f.sellQty)}
      <table class="tk-info"><tr><td>Value</td><td>${inr(q * ltp)}</td></tr>
        <tr><td>P&L on these</td><td>${inr(q * (ltp - p.avg))}</td></tr></table>
      <div class="tk-go"><button class="primary sell-go" data-sell ${q > 0 && q <= p.qty ? '' : 'disabled'}>SELL ${q.toLocaleString('en-IN')} · ${f.sellType === 'close' ? 'AT CLOSE' : 'MARKET'}</button></div>
      <h4>Stop-loss</h4>
      <div class="tk-inline">${field('', 'newStop', p.stop ?? '')}<button class="btn" data-setstop>Update</button>
        ${p.stop != null ? '<button class="btn" data-rmstop>Remove</button>' : ''}</div>
      <div class="mute small">${p.phase === 2 ? 'Phase 2: v3 has no stop now and sells on a close below its EMA.' : 'Raising the stop is fine; lowering or removing it in Phase 1 is a rule break. You can also drag the red line on the chart.'}</div>
      <h4>Target</h4>
      <div class="tk-inline">${field('', 'newTarget', p.target ?? '')}<button class="btn" data-settarget>Set</button>
        ${p.target != null ? '<button class="btn" data-rmtarget>Remove</button>' : ''}</div>
    </div>`;
  }

  wire() {
    const el = this.el, f = this.f;
    el.querySelectorAll('input[data-k]').forEach(inp => {
      inp.oninput = () => {
        f[inp.dataset.k] = inp.value;
        if (inp.dataset.k === 'qty') f.qtyTyped = true;
        if (['qty', 'stop', 'risk', 'limit', 'trigger', 'target', 'sellQty'].includes(inp.dataset.k)) this.refresh(inp);
      };
    });
    el.onclick = e => {
      const x = e.target.closest('button');
      if (!x || x.disabled) return;
      const d = x.dataset;
      if ('close' in d) return this.term.closeTicket();
      if (d.side) { f.side = d.side; return this.render(); }
      if (d.type) { f.type = d.type; return this.render(); }
      if (d.valid) { f.valid = d.valid; return this.render(); }
      if (d.stype) { f.sellType = d.stype; return this.render(); }
      if ('v3stop' in d) { f.stop = this.book.suggest(f.t).stop; return this.render(); }
      if ('auto' in d) { f.qtyTyped = false; return this.render(); }
      if (d.pct) { const p = this.book.s.pos[f.t]; f.sellQty = Math.max(1, Math.floor(p.qty * d.pct / 100)); return this.render(); }
      if ('go' in d) return this.term.placeOrder({ t: f.t, side: 'buy', type: f.type, qty: +f.qty, stop: +f.stop,
        target: f.target === '' || f.target == null ? null : +f.target, limit: +f.limit, trigger: +f.trigger, valid: f.valid });
      if ('sell' in d) return this.term.placeOrder({ t: f.t, side: 'sell', type: f.sellType, qty: +f.sellQty });
      const val = k => { const v = el.querySelector(`input[data-k="${k}"]`).value; return v === '' ? null : +v; };
      if ('setstop' in d) return this.term.changeStop(f.t, val('newStop'));
      if ('rmstop' in d) return this.term.changeStop(f.t, null);
      if ('settarget' in d) return this.term.changeTarget(f.t, val('newTarget'));
      if ('rmtarget' in d) return this.term.changeTarget(f.t, null);
    };
  }

  // re-render but keep the cursor in the field being typed in
  refresh(inp) {
    const k = inp.dataset.k, pos = inp.selectionStart;
    this.render();
    const again = this.el.querySelector(`input[data-k="${k}"]`);
    if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch { /* number inputs */ } }
  }
}

function field(label, k, v, extra = '') {
  return `<label class="tk-f">${label ? `<span>${label}</span>` : ''}<input data-k="${k}" inputmode="decimal" value="${v ?? ''}">${extra}</label>`;
}
