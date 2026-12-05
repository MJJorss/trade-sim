// First visit on a device: type the passphrase once.
export function showUnlock(app, onPass) {
  app.innerHTML = `
  <main class="page narrow">
    <h1>Trade Sim</h1>
    <p class="mute">The game files are locked. Type the passphrase once on this device.</p>
    <form id="uf" class="unlock" autocomplete="off">
      <input id="up" type="password" autocomplete="off" spellcheck="false" placeholder="Passphrase" aria-label="Passphrase">
      <button class="primary" type="submit">Unlock</button>
    </form>
    <p id="um" class="msg" role="status"></p>
    <p class="mute small">The passphrase is not saved anywhere. This device keeps a key that can open the
      games but cannot be read back out; <b>Forget this device</b> in the menu removes it.</p>
  </main>`;
  const f = app.querySelector('#uf'), inp = app.querySelector('#up'), msg = app.querySelector('#um');
  inp.focus();
  f.onsubmit = async e => {
    e.preventDefault();
    if (!inp.value) return;
    f.querySelectorAll('input,button').forEach(x => (x.disabled = true));
    msg.className = 'msg';
    msg.textContent = 'Unlocking… this takes a few seconds.';
    try {
      if (await onPass(inp.value)) return;
      msg.className = 'msg bad';
      msg.textContent = 'Wrong passphrase.';
    } catch (err) {
      msg.className = 'msg bad';
      msg.textContent = 'Could not unlock: ' + err.message;
    }
    f.querySelectorAll('input,button').forEach(x => (x.disabled = false));
    inp.select();
  };
}
