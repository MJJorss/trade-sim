// Saved games and settings in localStorage. Only pseudo-tickers, day numbers, the game's scaled prices
// and result numbers are stored: never real names, dates or prices.
const KEY = 'tradesim.v1';
const APP = 'trade-sim';
export const DEFAULTS = { model: 'itemised' };

// ls: a Storage-like object (tests pass their own); the browser's localStorage when left out.
export function makeStore(ls = null) {
  const L = () => ls || globalThis.localStorage;
  const read = () => { try { return JSON.parse(L().getItem(KEY)) || {}; } catch { return {}; } };
  return {
    all() { const s = read(); s.games ||= {}; return s; },
    save(s) { L().setItem(KEY, JSON.stringify(s)); },
    game(id) { return this.all().games[id] || null; },
    setGame(id, g) { const s = this.all(); s.games[id] = g; this.save(s); },

    // Past plays of a game, kept when it is played again: history['g002-1'] is game 2's first play.
    // A key is either a game id (the current play) or `id-n` (play n, finished and put away).
    played(key) { const s = this.all(); return (isPast(key) ? (s.history || {})[key] : s.games[key]) || null; },
    setPlayed(key, g) {
      const s = this.all();
      if (isPast(key)) (s.history ||= {})[key] = g; else s.games[key] = g;
      this.save(s);
    },
    pastPlays(id) { return Object.keys(this.all().history || {}).filter(k => k.startsWith(id + '-')).length; },
    // Every finished play, current and past, keyed as above
    finished() {
      const s = this.all(), out = {};
      for (const [k, g] of Object.entries(s.history || {})) out[k] = g;
      for (const [k, g] of Object.entries(s.games)) if (g.status === 'done') out[k] = g;
      return out;
    },
    // Puts a finished game away in the history and clears it, so it starts again from day 1.
    playAgain(id, now = new Date()) {
      const s = this.all(), g = s.games[id];
      if (!g || g.status !== 'done') return false;
      const n = Object.keys(s.history || {}).filter(k => k.startsWith(id + '-')).length + 1;
      (s.history ||= {})[`${id}-${n}`] = { ...g, play: n, putAway: now.toISOString() };
      delete s.games[id];
      this.save(s);
      return true;
    },
    flag(name) { return !!this.all()[name]; },
    setFlag(name, v = true) { const s = this.all(); s[name] = v; this.save(s); },
    settings() { return { ...DEFAULTS, ...(this.all().settings || {}) }; },
    setSetting(k, v) { const s = this.all(); s.settings = { ...DEFAULTS, ...(s.settings || {}), [k]: v }; this.save(s); },

    // One JSON file with every game and setting.
    backup(now = new Date()) {
      return JSON.stringify({ app: APP, v: 1, saved: now.toISOString(), data: this.all() });
    },

    // Checks a backup file without changing anything: { ok: false, why } or { ok: true, games, done, saved, data }.
    checkBackup(text) {
      let b;
      try { b = JSON.parse(text); } catch { return { ok: false, why: 'This is not a Trade Sim backup (not JSON).' }; }
      if (!b || b.app !== APP || !b.data || typeof b.data !== 'object') return { ok: false, why: 'This is not a Trade Sim backup.' };
      if (b.v !== 1) return { ok: false, why: `Backup version ${b.v} is newer than this app.` };
      const games = b.data.games && typeof b.data.games === 'object' ? b.data.games : {};
      for (const [id, g] of Object.entries(games)) {
        if (!/^g\d{3}$/.test(id) || !g || typeof g !== 'object') return { ok: false, why: `Game entry "${id}" is damaged.` };
      }
      const history = b.data.history && typeof b.data.history === 'object' ? b.data.history : {};
      for (const [k, g] of Object.entries(history)) {
        if (!isPast(k) || !g || typeof g !== 'object') return { ok: false, why: `Past play "${k}" is damaged.` };
      }
      const n = Object.keys(games).length, done = Object.values(games).filter(g => g.status === 'done').length;
      return { ok: true, games: n, done, past: Object.keys(history).length, saved: b.saved, data: { ...b.data, games, ...(b.data.history ? { history } : {}) } };
    },

    // Replaces everything saved on this device with the backup.
    restore(text) {
      const c = this.checkBackup(text);
      if (c.ok) this.save(c.data);
      return c;
    },
  };
}

export const isPast = key => /^g\d{3}-\d+$/.test(key);
export const baseId = key => key.slice(0, 4);
export const playNo = (key, pastPlays = 0) => (isPast(key) ? +key.slice(5) : pastPlays + 1);

export const store = makeStore();
