// Right column: v3's list for today as cards with mini charts.
import { px, lakh, signed, esc } from '../fmt.js';

const TIER = { H: ['HIGH', 'hi'], L: ['LOW', 'lo'], N: ['—', ''], U: ['—', ''] };
const MINI = 60;

// rank moved over the week: ▲ up, ▼ down; `zero` shows a dash for no move
export function move(chg, zero = false) {
  if (chg == null) return '';
  if (!chg) return zero ? '<span class="mute">–</span>' : '';
  return chg > 0 ? ` <span class="up">▲${chg}</span>` : ` <span class="down">▼${-chg}</span>`;
}

// "Sector #3 of 27" chip for a stock on shown day i; names the group when the card's own label differs
export function secChip(game, t, i, label) {
  const s = game.sectorOf(t, i);
  if (!s) return '';
  const name = s.g === label ? 'Sector' : esc(s.g);
  if (s.rank == null) return `<span class="schip" title="Too few traded stocks in this sector to rank">${name} unranked</span>`;
  const band = s.rank <= 5 ? 'top' : s.rank > s.of - 5 ? 'bot' : '';
  return `<span class="schip ${band}" title="Sector strength rank vs the Midcap, 1 = strongest">${name} #${s.rank}<span class="mute">/${s.of}</span>${move(s.chg)}</span>`;
}

export function renderCards(el, head, game, d, sel, book) {
  const i = game.abs(d);
  const list = game.list(d), more = game.more(d);
  head.innerHTML = `TODAY'S LIST <span class="mute">${list.length}${more ? ` (+${more} more)` : ''}</span>`;
  if (!list.length) {
    el.innerHTML = `<div class="empty">v3 found nothing to buy today.</div>`;
    return;
  }
  const p = game.rules, nPos = book.positions().length;
  el.innerHTML = list.map(x => {
    const st = game.stock(x.t);
    const c = st.c[i];
    const sz = book.suggest(x.t).qty;
    const [tn, tc] = TIER[x.tier] || TIER.U;
    const held = !!book.s.pos[x.t];
    const tag = held ? '<span class="ctag held">Held</span>'
      : nPos >= p.slots ? '<span class="ctag full">No slot left</span>'
        : st.sector && st.sector !== 'UNKNOWN' && book.sectorCount(st.sector) >= p.sector_cap ? '<span class="ctag full">Sector full</span>' : '';
    return `<div class="card${x.t === sel ? ' sel' : ''}${held ? ' held' : ''}" data-t="${esc(x.t)}">
      <div class="r1"><span class="rank">#${x.r}</span><b>${esc(x.t)}</b>${tag}<span class="tier ${tc}">${tn}</span></div>
      <div class="r2"><span>${esc(st.sector)}${st.size ? ' · ' + esc(st.size) : ''}</span>${secChip(game, x.t, i, st.sector)}</div>
      <canvas class="mini"></canvas>
      <div class="r3"><span>LTP <b>${px(c)}</b></span>
        <span title="RS20 ${signed(x.rs20, 1)} · RS60 ${signed(x.rs60, 1)}">RS ${signed(x.rs, 1)}</span>
        <span>stop ${px(x.sp)}%</span></div>
      <div class="r4"><span>v3 size <b>${sz.toLocaleString('en-IN')}</b> sh · ${lakh(sz * c)}</span>
        <button class="buy" data-buy="${esc(x.t)}" ${book.s.done ? 'disabled' : ''}>Buy</button></div>
    </div>`;
  }).join('') + (more ? `<div class="more mute">+${more} more names on v3's list today, not shown</div>` : '');
  el.querySelectorAll('.card').forEach(card => drawMini(card.querySelector('canvas'), game.stock(card.dataset.t), i));
}

export function drawMini(cv, st, i) {
  const w = cv.clientWidth || 260, h = cv.clientHeight || 44, r = window.devicePixelRatio || 1;
  cv.width = Math.round(w * r);
  cv.height = Math.round(h * r);
  const g = cv.getContext('2d');
  g.scale(r, r);
  const idx = [];
  for (let k = i; k >= 0 && idx.length < MINI; k--) if (!Number.isNaN(st.c[k])) idx.unshift(k);
  if (idx.length < 2) return;
  const cs = idx.map(k => st.c[k]), ms = idx.map(k => st.ma50[k]);
  const all = cs.concat(ms.filter(v => !Number.isNaN(v)));
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const X = k => 2 + (k / (idx.length - 1)) * (w - 6), Y = v => 3 + (1 - (v - lo) / span) * (h - 6);
  const upTrend = cs[cs.length - 1] >= cs[0];
  const col = upTrend ? '#26a69a' : '#ef5350';
  g.beginPath();
  cs.forEach((v, k) => (k ? g.lineTo(X(k), Y(v)) : g.moveTo(X(k), Y(v))));
  g.lineTo(X(cs.length - 1), h);
  g.lineTo(X(0), h);
  g.closePath();
  g.fillStyle = upTrend ? 'rgba(38,166,154,0.12)' : 'rgba(239,83,80,0.12)';
  g.fill();
  g.beginPath();
  cs.forEach((v, k) => (k ? g.lineTo(X(k), Y(v)) : g.moveTo(X(k), Y(v))));
  g.strokeStyle = col;
  g.lineWidth = 1.4;
  g.stroke();
  g.setLineDash([3, 3]);
  g.beginPath();
  let on = false;
  ms.forEach((v, k) => {
    if (Number.isNaN(v)) { on = false; return; }
    on ? g.lineTo(X(k), Y(v)) : g.moveTo(X(k), Y(v));
    on = true;
  });
  g.strokeStyle = '#4184f3';
  g.lineWidth = 1;
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = col;
  g.beginPath();
  g.arc(X(cs.length - 1), Y(cs[cs.length - 1]), 2.2, 0, 7);
  g.fill();
}
