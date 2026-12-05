// Sector strength for one shown day, from the game file's "sec" table (pure: no DOM).
// Each group's r20 / r60 is the median 20- and 60-day return of its liquid stocks minus the
// Midcap's return over the same sessions, as of that day's close. Score = their average; rank 1
// is the strongest. `chg` compares with the rank a week (WEEK sessions) earlier: + = moved up.

export const WEEK = 5;

function rowAt(sec, i) {
  const k = i - sec.from;
  return k >= 0 && k < sec.n.length ? k : -1;
}

function ranked(sec, k) {
  const rows = [];
  sec.g.forEach((g, j) => {
    const r20 = sec.r20[k][j], r60 = sec.r60[k][j], n = sec.n[k][j];
    if (r20 == null || r60 == null || n == null) return;
    rows.push({ g, r20, r60, n, score: (r20 + r60) / 2 });
  });
  rows.sort((a, b) => b.score - a.score || a.g.localeCompare(b.g));
  rows.forEach((r, j) => { r.rank = j + 1; });
  return rows;
}

// [{g, r20, r60, n, score, rank, prev, chg}] strongest first; [] when the file has no table.
export function sectorRanks(raw, i) {
  const sec = raw.sec;
  if (!sec || !sec.g || !sec.g.length) return [];
  const k = rowAt(sec, i);
  if (k < 0) return [];
  const now = ranked(sec, k);
  const kb = rowAt(sec, i - WEEK);
  const before = kb < 0 ? new Map() : new Map(ranked(sec, kb).map(r => [r.g, r.rank]));
  for (const r of now) {
    r.prev = before.get(r.g) ?? null;
    r.chg = r.prev == null ? null : r.prev - r.rank;
  }
  return now;
}

// How many of today's list stocks fall in each group.
export function listCounts(game, d) {
  const m = new Map();
  for (const x of game.list(d)) {
    const g = game.byT.get(x.t)?.grp;
    if (g) m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}
