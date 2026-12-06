// The list of games: numbers only, no dates or hints.
import { store } from '../store.js';
import { pct } from '../fmt.js';

export function showGames(app, ids, play) {
  const saved = store.all().games;
  const status = id => {
    const g = saved[id], past = store.pastPlays(id);
    const again = past ? ` · play ${past + 1}` : '';
    if (!g) return ['new', past ? `New play · played ${past}× before` : 'New'];
    if (g.status === 'done') return ['done', (g.result ? `Finished: you ${pct(g.result.you, 1)}, v3 ${pct(g.result.v3, 1)}` : 'Finished') + again];
    return ['live', `Day ${g.day + 1} of 120${again}`];
  };
  // a random new game is one never played; a game started again is not new to you
  const fresh = ids.filter(id => !saved[id] && !store.pastPlays(id));
  const live = ids.filter(id => saved[id] && saved[id].status !== 'done');
  app.innerHTML = `
  <main class="page">
    <div class="pagehead">
      <h1>Trade Sim</h1>
      <span class="mute">${ids.length} games · ${live.length} in progress · ${ids.length - fresh.length - live.length} finished</span>
      <span class="sp"></span>
      <a class="btn" href="#help">How to play</a>
      <a class="btn" href="#journal">Journal</a>
      <a class="btn" href="#settings">Settings</a>
    </div>
    <p class="mute">Each game is 120 real trading days of the Indian market with names, dates and prices disguised.
      Which period it is stays hidden until the game ends.</p>
    <div class="actions"><button class="primary" id="gRandom" ${fresh.length ? '' : 'disabled'}>Play a random new game</button></div>
    <div class="grid">${ids.map(id => {
      const [k, txt] = status(id);
      return `<button class="tile ${k}" data-id="${id}"><b>Game ${parseInt(id.slice(1), 10)}</b><span>${txt}</span></button>`;
    }).join('')}</div>
  </main>`;
  app.querySelector('.grid').onclick = e => {
    const b = e.target.closest('.tile');
    if (b) play(b.dataset.id);
  };
  app.querySelector('#gRandom').onclick = () => play(fresh[Math.floor(Math.random() * fresh.length)]);
}
