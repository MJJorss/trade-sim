// Bottom tabs: positions, orders, trade log, rule breaks.
import { typeName } from '../engine.js';
import { BREAK, NOTES } from '../rules.js';
import { px, inr, pct, num, cls, esc, signed } from '../fmt.js';

export function tabCounts(book) {
  return {
    pos: book.positions().length,
    ord: book.openOrders().length + book.positions().reduce((a, p) => a + (p.stop != null) + (p.target != null), 0),
    log: book.s.trades.length,
    brk: book.s.breaks.filter(b => !NOTES.has(b.rule)).length,
  };
}

export function renderTab(tab, book, g) {
  if (tab === 'pos') return positions(book, g);
  if (tab === 'ord') return orders(book, g);
  if (tab === 'log') return tradeLog(book, g);
  return breaks(book, g);
}

function positions(book, g) {
  const ps = book.positions();
  if (!ps.length) return `<div class="empty">No positions. Tap Buy on a list card to open one.</div>`;
  let pl = 0;
  const rows = ps.map(p => {
    const ltp = book.lastClose(p.t), v = (ltp - p.avg) * p.qty;
    pl += v;
    const risk = book.posRisk(p);
    const r = p.trade.risk0 > 0 ? v / p.trade.risk0 : NaN;
    return `<tr data-t="${esc(p.t)}"><td><b>${esc(p.t)}</b> <span class="mute small">CNC</span></td><td>${p.qty.toLocaleString('en-IN')}</td>
      <td>${px(p.avg)}</td><td>${px(ltp)}</td><td class="${cls(v)}">${inr(v)}</td><td class="${cls(v)}">${pct((ltp / p.avg - 1) * 100)}</td>
      <td>${p.stop == null ? '<span class="warn">none</span>' : px(p.stop)}</td><td>${inr(risk)}</td><td class="${cls(r)}">${num(r, 2)}R</td>
      <td>${p.phase === 2 ? '<span class="ph2">Phase 2</span>' : 'Phase 1'}</td>
      <td><button class="mini sellb" data-sell="${esc(p.t)}">Sell</button></td></tr>`;
  }).join('');
  return `<table class="grid-t"><thead><tr><th>Instrument</th><th>Qty</th><th>Avg</th><th>LTP</th><th>P&L</th><th>%</th><th>Stop</th>
    <th>Risk to SL</th><th>R now</th><th>Phase</th><th></th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td colspan="4">Open P&L</td><td class="${cls(pl)}">${inr(pl)}</td><td colspan="6"></td></tr></tfoot></table>`;
}

function orders(book, g) {
  const open = book.openOrders();
  const legs = book.positions().flatMap(p => [
    p.stop != null ? `<tr><td>#${p.stopId}</td><td>${esc(p.t)}</td><td>SL-M SELL</td><td>${p.qty.toLocaleString('en-IN')}</td><td>trigger ${px(p.stop)}</td>
      <td><span class="st-open">TRIGGER PENDING</span></td><td></td></tr>` : '',
    p.target != null ? `<tr><td>#${p.targetId}</td><td>${esc(p.t)}</td><td>TARGET (LIMIT SELL)</td><td>${p.qty.toLocaleString('en-IN')}</td><td>${px(p.target)}</td>
      <td><span class="st-open">OPEN</span></td><td></td></tr>` : '']).join('');
  const openRows = open.map(o => `<tr><td>#${o.id}</td><td>${esc(o.t)}</td><td>${o.side.toUpperCase()} ${esc(typeName(o))}</td>
      <td>${o.qty.toLocaleString('en-IN')}</td><td>${o.side === 'buy' ? 'stop ' + px(o.stop) : ''}${o.valid === 'day' ? ' · Day' : ''}</td>
      <td><span class="st-open">OPEN</span> <span class="mute small">${g.label(o.placed)}</span></td>
      <td><button class="mini" data-cancel="${o.id}">Cancel</button></td></tr>`).join('');
  const done = book.s.orders.filter(o => o.status !== 'open').slice().reverse().slice(0, 60);
  const hist = done.map(o => `<tr class="hist"><td>#${o.id}</td><td>${esc(o.t)}</td><td>${o.side.toUpperCase()} ${esc(typeName(o))}</td>
      <td>${o.qty.toLocaleString('en-IN')}</td><td>${o.fillPx != null ? '@ ' + px(o.fillPx) : ''}</td>
      <td><span class="st-${o.status}">${o.status.toUpperCase()}</span> <span class="mute small">${g.label(o.doneI ?? o.placed)}</span></td>
      <td class="mute small">${esc(o.reason || '')}</td></tr>`).join('');
  if (!open.length && !legs && !hist) return `<div class="empty">No orders.</div>`;
  return `<table class="grid-t"><thead><tr><th>ID</th><th>Instrument</th><th>Order</th><th>Qty</th><th>Price</th><th>Status</th><th></th></tr></thead>
    <tbody>${openRows}${legs}${hist}</tbody></table>`;
}

function tradeLog(book, g) {
  const tr = book.s.trades.slice().reverse();
  if (!tr.length) return `<div class="empty">No closed trades yet.</div>`;
  return `<table class="grid-t"><thead><tr><th>Instrument</th><th>In</th><th>Out</th><th>Qty</th><th>Avg</th><th>Exit</th><th>Why</th>
    <th>Charges</th><th>Net P&L</th><th>R</th><th></th></tr></thead><tbody>${tr.map(t => `<tr data-t="${esc(t.t)}">
    <td><b>${esc(t.t)}</b></td><td>${g.label(t.entryI)}</td><td>${g.label(t.exitI)}</td><td>${t.qty.toLocaleString('en-IN')}</td>
    <td>${px(t.avg)}</td><td>${px(t.exit)}</td><td>${esc(t.why)}</td><td>${inr(t.charges, 2)}</td>
    <td class="${cls(t.net)}">${inr(t.net)}</td><td class="${cls(t.r)}">${t.r == null ? '—' : signed(t.r) + 'R'}</td>
    <td>${t.breaks.length ? `<span class="tag bad" title="${esc(t.breaks.map(k => BREAK[k]).join(', '))}">${t.breaks.length} break${t.breaks.length > 1 ? 's' : ''}</span>` : '<span class="tag ok">clean</span>'}</td>
    </tr>`).join('')}</tbody></table>`;
}

function breaks(book, g) {
  const bs = book.s.breaks.slice().reverse();
  if (!bs.length) return `<div class="empty">No rule breaks.</div>`;
  return `<table class="grid-t"><thead><tr><th>Day</th><th>Instrument</th><th>Rule</th><th>Detail</th></tr></thead><tbody>${bs.map(b =>
    `<tr class="${NOTES.has(b.rule) ? 'note' : ''}" data-t="${esc(b.t)}"><td>${g.label(b.i)}</td><td>${esc(b.t)}</td>
     <td>${NOTES.has(b.rule) ? 'Note: ' : ''}${esc(BREAK[b.rule])}</td><td class="mute">${esc(b.detail)}</td></tr>`).join('')}</tbody></table>`;
}
