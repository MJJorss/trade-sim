// Journal: every finished game together, and the trade book as a CSV file.
import { store } from '../store.js';
import { BREAK } from '../rules.js';
import { journal, tradebookCSV } from '../report.js';
import { loadFinished, playLabel } from './report.js';
import { baseId, playNo } from '../store.js';
import { inr, pct, num, cls, esc } from '../fmt.js';

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export const today = () => new Date().toISOString().slice(0, 10);

export async function showJournal(app, { vault, rules }) {
  // games finished before results were saved get them worked out once
  const missing = Object.entries(store.finished()).filter(([, g]) => g.book && !g.result).map(([id]) => id);
  if (missing.length) {
    app.innerHTML = `<main class="page narrow"><p class="mute">Working out ${missing.length} finished game${missing.length > 1 ? 's' : ''}…</p></main>`;
    for (const id of missing) await loadFinished(vault, rules, id);
  }
  const plays = store.finished(), j = journal(plays);
  const head = `<div class="pagehead"><h1>Journal</h1><span class="mute">${j.n} finished play${j.n === 1 ? '' : 's'}</span><span class="sp"></span>
    <button class="btn" id="jCsv" ${j.all.n ? '' : 'disabled'}>Export trade book (CSV)</button>
    <a class="btn" href="#settings">Settings</a><a class="btn" href="#games">Games</a></div>`;
  if (!j.n) {
    app.innerHTML = `<main class="page">${head}<p class="mute">Finish a game to see it here: your results against v3's own book, clean trades against rule-break trades, and every rule break.</p></main>`;
    return;
  }
  const kinds = [['All trades', j.all], ['Clean trades', j.clean], ['Rule-break trades', j.dirty]];
  const breaks = Object.entries(j.breaks).sort((a, b) => b[1] - a[1]);
  app.innerHTML = `<main class="page report">${head}
    <div class="rc-tiles">
      <div class="rc-tile you"><span class="mute">You, average per game</span><b class="${cls(j.you)}">${pct(j.you)}</b><span class="small mute">beat v3 in ${j.beatV3} of ${j.n}</span></div>
      <div class="rc-tile v3"><span class="mute">v3's own book, average</span><b class="${cls(j.v3)}">${pct(j.v3)}</b><span class="small mute">same days</span></div>
      <div class="rc-tile idx"><span class="mute">Midcap index, average</span><b class="${cls(j.idx)}">${pct(j.idx)}</b><span class="small mute">buy and hold</span></div>
    </div>
    <h2>Clean against rule-break trades</h2>
    <table class="grid-t rc-num"><thead><tr><th></th><th>Trades</th><th>Won</th><th>Average R</th><th>Net P&amp;L</th><th>Charges</th></tr></thead><tbody>
    ${kinds.map(([h, s]) => `<tr><td class="mute">${h}</td><td>${s.n}</td><td>${s.n ? `${s.wins} (${Math.round(s.winPct)}%)` : '—'}</td>
      <td class="${cls(s.avgR)}">${num(s.avgR, 2)}${Number.isFinite(s.avgR) ? 'R' : ''}</td><td class="${cls(s.net)}">${inr(s.net)}</td><td>${inr(s.charges)}</td></tr>`).join('')}
    </tbody></table>
    <h2>Rule breaks, all games</h2>
    ${breaks.length ? `<div class="rc-chips">${breaks.map(([k, v]) => `<span class="chip static">${esc(BREAK[k] || k)} <b>${v}</b></span>`).join('')}</div>`
      : '<p class="ok-line">No rule breaks in any finished game.</p>'}
    <h2>Games</h2>
    <table class="grid-t"><thead><tr><th>Game</th><th>You</th><th>v3</th><th>Midcap</th><th>Your max drawdown</th><th>Trades</th><th>Clean</th><th>Rule-break</th><th>Breaks</th><th>Charges</th></tr></thead><tbody>
    ${j.rows.map(r => `<tr class="link" data-id="${r.id}"><td><b>${playLabel(r.id)}</b></td><td class="${cls(r.you)}">${pct(r.you)}</td>
      <td class="${cls(r.v3)}">${pct(r.v3)}</td><td class="${cls(r.idx)}">${pct(r.idx)}</td><td class="${cls(r.ddYou)}">${pct(r.ddYou)}</td>
      <td>${r.trades}</td><td>${r.clean}</td><td>${r.dirty}</td><td>${Object.values(r.breaks).reduce((a, b) => a + b, 0)}</td><td>${inr(r.charges)}</td></tr>`).join('')}
    </tbody></table>
    <p class="mute small">The CSV holds the real names and prices of your trades. It is made on this device when you ask for it.</p>
  </main>`;
  app.querySelectorAll('tr.link').forEach(tr => (tr.onclick = () => (location.hash = '#report/' + tr.dataset.id)));
  app.querySelector('#jCsv').onclick = async e => {
    const b = e.target;
    b.disabled = true;
    b.textContent = 'Preparing…';
    try {
      const items = [];
      for (const r of j.rows) {
        const id = baseId(r.id);
        items.push({ id, play: playNo(r.id, store.pastPlays(id)), lead: r.lead, state: plays[r.id].book, rv: await vault.reveal(id) });
      }
      // the byte-order mark tells Excel the file is UTF-8
      download(`trade-sim-tradebook-${today()}.csv`, '﻿' + tradebookCSV(items, k => BREAK[k] || k), 'text/csv;charset=utf-8');
    } finally {
      b.disabled = false;
      b.textContent = 'Export trade book (CSV)';
    }
  };
}
