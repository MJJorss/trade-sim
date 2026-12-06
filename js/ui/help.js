// How to play. The general text lives here; the system's own rules come from the
// encrypted rules card, so the public code holds none of its numbers.
import { esc } from '../fmt.js';

const HOW = [
  ['The goal',
   `Each game replays 120 real trading days of the Indian market. Stock names, dates and prices are disguised,
    so you cannot know which period it is. Every day your system (v3) shows the stocks it would buy. You pick,
    size and protect your trades, and at the end you see how you did against v3's own book on the same days.`],
  ['Reading the screen',
   `<b>Top bar:</b> game, day, your NAV, cash, heat (the risk you took at entry on open trades), v3's size level today
    and slots used, plus the two gates.
    <b>Main chart:</b> the selected stock with its 20, 50, 150 and 200-day averages and relative volume (volume as a
    multiple of its 50-day average). <b>Midcap strip</b> under it: the Midcap index candles with its 21-day average.
    <b>Vol</b> and <b>Midcap</b> buttons hide those panes to give the stock more room. <b>Right column:</b> today's list. <b>Tabs</b> at the bottom: positions, orders, trade log and rule breaks.`],
  ['Making room',
   `The <b>◫</b> button in the top bar lists every part of the screen you can hide: the top-bar figures, gate bar,
    sector strip, quote line, chart tips, the Volume and Midcap panes, the positions panel and the stock list.
    Many panels also have their own <b>×</b> or <b>▸</b>. A hidden list folds into a slim <b>LIST</b> tab at the right
    (the order ticket still opens over it). A hidden gate bar comes back by itself on a day a gate shuts.
    <b>Show everything</b> in the menu puts it all back. Choices are kept on this device.`],
  ['Size level',
   `v3 sizes smaller after losses, and the game sizes "v3 size" the same way. Size is measured against
    <b>capital</b>: start capital plus closed results, with open profit left out. When capital drops below its own
    recent average v3 steps down in size at once; it steps back up one level at a time, only after capital has held
    above the line for a few days. A sharp fall in the whole book over the last few days sizes that day's buys one
    level smaller still, and a deep fall from the best capital so far cuts size again until a new high.
    The top bar shows today's level; hover it to see why. Your rules below give the exact figures.`],
  ['The two gates and the red shading',
   `<b>Hold gate:</b> the Midcap index must close above its 21-day average. On a day it closes below, the day is
    shaded red on the Midcap strip and in the stock chart, the gate bar turns red, and v3 sells everything at that
    close and buys nothing. <b>New buys:</b> the Super Indicator on the same index must also be bullish before v3
    buys; when it is not, the gate bar turns amber and v3 only holds.`],
  ['Sector strength',
   `The strip under the gate bar shows the five strongest sectors that day, with ▲▼ for places moved in the last
    week. Tap it for every sector. Strength is the median return of a sector's traded stocks over 20 and 60 days,
    minus the Midcap's return over the same days, ranked on the average of the two. Cards and the price row show
    each stock's sector rank (green = top 5, red = bottom 5). Where a card says UNKNOWN, the chip names the closest
    sector. The Midcap candles take each day's close from the gate and the day's shape from a closely matching
    midcap index, so the gate verdict and its average always agree with the chart.`],
  ['Picking from the list',
   `The cards are in v3's order. Each shows a mini chart, sector and its strength rank, size class, RS tier, RS strength, v3's stop
    distance and the size v3 would buy given your capital, today's size level and your open risk. Tap a card to open it in the main
    chart. <b>Buy</b> opens an order ticket filled in with v3's size and stop; you can change both.
    "+N more" means v3 had more names that day than the 12 shown.`],
  ['How a day works',
   `You always see the market at the <b>close</b> of a day. <b>Buy at close</b> and <b>Sell at close</b> fill at
    that close, as v3 does. Market orders fill at the next open; limit and stop orders fill on later days by the
    usual rules, assuming the worst when one bar reaches two prices. A bar that opened, closed and traded at one
    price (a locked circuit) fills nothing. <b>Next day ▶</b> (or the → key) moves on one day.`],
  ['Stops and Phase 2',
   `Every buy needs a stop, which works like an SL-M sell order and fills at the stop or at a lower open.
    Once a stock has run far enough above your entry it enters <b>Phase 2</b> (see your rules below): the chart shows
    its exit average, and the game prompts you on the day v3 would sell. Several exits on one day fold into one row
    (<b>List</b> shows each). <b>×</b> closes a prompt for that day; <b>⚑ Exits</b> in the chart bar brings it back. Closing a
    prompt is not selling: an exit you skip is still logged as a rule break.`],
  ['Charges',
   `Delivery charges are itemised on every fill (STT, exchange, SEBI, stamp duty, GST, DP charge), as on a
    contract note. A flat 0.1% a side is available in Settings.`],
  ['Rule breaks',
   `Nothing stops you from breaking a rule. Each break is logged with its day and shown in the Rule breaks tab and
    the report card: buying with a gate closed, holding through a gate close, buying off the list, sizing above
    v3's, missing or widening a stop, adding to a position, too many slots or too many in one sector, and missing
    a Phase 2 exit. A trade with no break is <b>clean</b>.`],
  ['Report card and reveal',
   `When the game ends you see your NAV against v3's own book and the Midcap index, your trades next to v3's,
    and your rule breaks. Then the real dates and the real names of the stocks are revealed, with what they did
    over the following weeks. <b>Play again</b> on the report card starts the same game from day 1; the finished
    play stays in your Journal as play 1, 2 and so on, each with its own report card.`],
  ['Chart controls',
   `Zoom with the <b>+ / −</b> buttons, the mouse wheel or a pinch; drag to scroll back; <b>Fit</b> shows
    everything. <b>1D / 1W</b> switches to weekly candles (10- and 40-week averages). Press and hold for the
    crosshair. Days are labelled D−249 … D0 (history) and D+1 … D+120 (the game), never with dates.`],
  ['Saving',
   `The game saves after every step, so you can close the app at any time and carry on later. Several games can
    be in progress at once. Export / Import backup keeps your games safe if the browser is reset.`],
];

export function showHelp(app, rules, done) {
  const card = rules && rules.sections ? rules.sections : [];
  app.innerHTML = `
  <main class="page help">
    <div class="pagehead"><h1>How to play</h1><span class="sp"></span>
      <button class="primary" id="hDone">${location.hash === '#help' && done ? 'Go to the games' : 'Close'}</button></div>
    <nav class="toc">${HOW.map(([h], k) => `<a href="#h${k}" data-k="${k}">${esc(h)}</a>`).join('')}
      ${card.length ? `<a data-k="rules">Your system's rules</a>` : ''}</nav>
    ${HOW.map(([h, p], k) => `<section id="h${k}"><h2>${esc(h)}</h2><p>${p}</p></section>`).join('')}
    ${card.length ? `<section id="hrules" class="rules"><h2>Your system's rules</h2>
      <p class="mute small">${esc(rules.title || '')} · from the encrypted rules card</p>
      ${card.map(s => `<h3>${esc(s.h)}</h3><p>${esc(s.p)}</p>`).join('')}</section>` : ''}
  </main>`;
  app.querySelector('.toc').onclick = e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    app.querySelector(a.dataset.k === 'rules' ? '#hrules' : '#h' + a.dataset.k).scrollIntoView({ behavior: 'smooth' });
  };
  app.querySelector('#hDone').onclick = done;
}
