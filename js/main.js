// Start-up and screens: unlock → (How to play on first launch) → games → terminal.
import { Vault } from './data.js';
import { loadKey, saveKey, forgetKey } from './keystore.js';
import { store } from './store.js';
import { Game } from './game.js';
import { showUnlock } from './ui/unlock.js';
import { showGames } from './ui/games.js';
import { showHelp } from './ui/help.js';
import { Terminal } from './ui/terminal.js';
import { showReport } from './ui/report.js';
import { showJournal } from './ui/journal.js';
import { showSettings } from './ui/settings.js';
import { registerWorker } from './offline.js';
import { esc } from './fmt.js';

const app = document.getElementById('app');
const vault = new Vault();
let rules = null, term = null, back = '#games';

function message(title, text) {
  app.innerHTML = `<main class="page narrow"><h1>${esc(title)}</h1><p class="mute">${esc(text)}</p></main>`;
}

async function start() {
  let idx;
  try {
    idx = await vault.index();
  } catch (e) {
    return message('Game files not found', e.message);
  }
  const k = await loadKey(idx.kdf.salt);
  if (k && await vault.tryKey(k)) return unlocked();
  showUnlock(app, async pass => {
    const key = await vault.keyFrom(pass);
    if (!await vault.tryKey(key)) return false;
    try { await saveKey(key, idx.kdf.salt); } catch { /* private window: unlock again next time */ }
    unlocked();
    return true;
  });
}

async function unlocked() {
  rules = await vault.rules();
  addEventListener('hashchange', route);
  if (!store.flag('seenHelp')) location.hash = '#help';
  route();
}

let routeNo = 0;
async function route() {
  const h = location.hash, no = ++routeNo;
  const current = () => no === routeNo;
  if (term) { term.destroy(); term = null; }
  scrollTo(0, 0);
  if (h === '#help') {
    return showHelp(app, rules, () => {
      store.setFlag('seenHelp');
      location.hash = back;
    });
  }
  const m = h.match(/^#(play|report)\/(g\d{3})$/) || h.match(/^#(report)\/(g\d{3}-\d+)$/);
  try {
    if (m && m[1] === 'play') {
      back = h;
      app.innerHTML = `<main class="page narrow"><p class="mute">Opening game ${parseInt(m[2].slice(1), 10)}…</p></main>`;
      const raw = await vault.game(m[2]);
      if (current()) term = new Terminal(app, new Game(m[2], raw, rules));
      return;
    }
    if (m) {                                          // report card: only for a finished game
      back = h;
      const r = await showReport(app, { vault, rules, id: m[2] });
      if (current()) term = r; else r.destroy();
      return;
    }
    if (h === '#journal') { back = h; return await showJournal(app, { vault, rules }); }
    if (h === '#settings') { back = h; return showSettings(app, { vault }); }
    back = '#games';
    showGames(app, (await vault.index()).games, id => {
      const g = store.game(id);
      location.hash = (g && g.status === 'done' ? '#report/' : '#play/') + id;
    });
  } catch (e) {
    if (current()) message('Could not open that', e.message);
  }
}

document.addEventListener('ts:forget', async () => {
  if (!confirm('Forget the key on this device? You will need the passphrase next time. Saved games stay.')) return;
  await forgetKey();
  location.hash = '';
  location.reload();
});

registerWorker();
start();
