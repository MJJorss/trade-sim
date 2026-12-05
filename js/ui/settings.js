// Settings: cost model, backup and restore, forget this device.
import { store } from '../store.js';
import { RATES } from '../engine.js';
import { download, today } from './journal.js';
import { cachedGames, cacheAllGames } from '../offline.js';

export function showSettings(app, { vault } = {}) {
  const set = store.settings(), all = store.all();
  const n = Object.keys(all.games).length;
  app.innerHTML = `
  <main class="page settings">
    <div class="pagehead"><h1>Settings</h1><span class="sp"></span><a class="btn" href="#journal">Journal</a><a class="btn" href="#games">Games</a></div>

    <section><h2>Charges</h2>
      <label class="opt"><input type="radio" name="model" value="itemised" ${set.model === 'itemised' ? 'checked' : ''}>
        <span><b>Itemised delivery charges</b><br><span class="mute">STT ${RATES.stt * 100}% each side, exchange and SEBI fees, GST, stamp duty on buys,
        and the ₹${RATES.dp} DP charge once per stock per selling day. Zero brokerage, as at most discount brokers.</span></span></label>
      <label class="opt"><input type="radio" name="model" value="flat" ${set.model === 'flat' ? 'checked' : ''}>
        <span><b>Flat ${RATES.flat * 100}% per side</b><br><span class="mute">A simple round figure.</span></span></label>
      <p class="mute small">Applies to games you start from now on. A game keeps the charges it started with.</p>
    </section>

    <section><h2>Backup</h2>
      <p class="mute">Your games are saved in this browser only. A backup is one file with every game (${n} now) and your settings.
        It holds disguised tickers and prices, no real names or dates.</p>
      <div class="actions"><button class="btn" id="sExport">Export backup</button>
        <label class="btn">Import backup<input type="file" id="sImport" accept=".json,application/json" hidden></label></div>
      <p class="msg" id="sMsg"></p>
    </section>

    <section><h2>Playing offline</h2>
      <p class="mute">The app itself works without a connection once it has been opened. A game needs its file on the device:
        each game you open is kept, and this button keeps all of them (around 1 MB each, still encrypted).
        Report cards need a connection the first time.</p>
      <p id="sOff" class="small">Checking…</p>
      <div class="actions"><button class="btn" id="sKeep" disabled>Keep all games on this device</button></div>
    </section>

    <section><h2>This device</h2>
      <p class="mute">The key that opens the game files is kept on this device so you do not type the passphrase every time.
        Forgetting it means typing the passphrase again next time. Saved games stay.</p>
      <div class="actions"><button class="btn danger" id="sForget">Forget this device</button></div>
    </section>
  </main>`;
  const $ = s => app.querySelector(s), msg = (t, bad = false) => { $('#sMsg').textContent = t; $('#sMsg').className = 'msg' + (bad ? ' bad' : ' good'); };
  app.querySelectorAll('input[name=model]').forEach(r => (r.onchange = () => store.setSetting('model', r.value)));
  $('#sExport').onclick = () => {
    download(`trade-sim-backup-${today()}.json`, store.backup(), 'application/json');
    msg('Backup file made. Keep it somewhere safe, such as your cloud drive.');
  };
  $('#sImport').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const text = await f.text();
    const c = store.checkBackup(text);
    if (!c.ok) return msg(c.why, true);
    const when = c.saved ? ` made ${new Date(c.saved).toLocaleString('en-IN')}` : '';
    if (!confirm(`Replace everything saved on this device (${n} game${n === 1 ? '' : 's'}) with the backup${when} (${c.games} game${c.games === 1 ? '' : 's'}, ${c.done} finished)?`)) return;
    store.restore(text);
    msg(`Backup restored: ${c.games} game${c.games === 1 ? '' : 's'}.`);
    setTimeout(() => showSettings(app, { vault }), 1200);
  };
  $('#sForget').onclick = () => document.dispatchEvent(new CustomEvent('ts:forget'));
  if (vault) offlinePart($, vault);
}

async function offlinePart($, vault) {
  const off = $('#sOff'), keep = $('#sKeep');
  if (!globalThis.caches) { off.textContent = 'This browser cannot keep files for offline play.'; return; }
  const ids = (await vault.index()).games;
  const show = n => {
    off.innerHTML = `<b>${n}</b> of ${ids.length} games kept on this device.`;
    keep.disabled = n >= ids.length;
  };
  show(await cachedGames(vault.base, ids));
  keep.onclick = async () => {
    keep.disabled = true;
    try {
      await cacheAllGames(vault.base, ids, (d, n) => (off.innerHTML = `Keeping games: <b>${d}</b> of ${n}…`));
      show(await cachedGames(vault.base, ids));
    } catch (e) {
      off.innerHTML = `<span class="down">Stopped: ${e.message}. Try again with a connection.</span>`;
      keep.disabled = false;
    }
  };
}
