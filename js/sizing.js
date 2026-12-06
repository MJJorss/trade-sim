// v3's position-size level: the equity ladder, the short-term loss breaker and the cut from peak.
// A port of the research engine's own sizing layers, step for step (including its arithmetic,
// so a flat stretch behaves as it does there). Pure: no DOM. Every number comes from the rules
// card (rules.sizing); a card without it means full size always.
//
//   snaps: one [base, equity] per completed game day, oldest first, plus today's last.
//          base = start capital + closed results (never open profit); equity = base + open result.
//   tier:  the ladder step carried from the day before (0 = full size).
//
// Ladder: base below its own average of the last `ma_days` days by more than a step's bound
// drops to that step at once; coming back up needs `confirm_days` days above the bound plus
// k × the base's daily volatility, one step at a time. Breaker: equity down `fast_pct` or more over
// `fast_days` days sizes one step deeper (for that day). Peak cut: base at or under `dd_trigger`
// × its highest value multiplies size by `dd_cut` until a new high.

const col = (snaps, k, n) => (n ? snaps.slice(-n) : snaps).map(s => s[k]);

function sigmaPct(z, snaps) {
  const v = col(snaps, 0, z.sigma_days + 1);
  if (v.length < 3) return 0;
  const ch = [];
  for (let k = 1; k < v.length; k++) if (v[k - 1]) ch.push((v[k] - v[k - 1]) / v[k - 1] * 100);
  if (ch.length < 2) return 0;
  const m = ch.reduce((a, b) => a + b, 0) / ch.length;
  return Math.sqrt(ch.reduce((a, b) => a + (b - m) ** 2, 0) / (ch.length - 1));
}

// the ladder step for today, from yesterday's
export function ladder(z, snaps, base, tier) {
  if (!snaps.length) return 0;
  const vals = col(snaps, 0, z.ma_days);
  let sum = 0;
  for (const v of vals) sum += v;                        // left to right, as the engine sums
  const ma = sum / vals.length;
  if (!(ma > 0)) return tier;
  const below = Math.max(0, (ma - base) / ma * 100);
  let raw = z.mult.length - 1;
  for (let k = 0; k < z.bound.length; k++) if (below <= z.bound[k]) { raw = k; break; }
  if (raw > tier) return raw;                            // cutting risk needs no confirmation
  if (raw < tier) {
    const target = tier - 1;
    const trig = ma * (1 - z.bound[target] / 100) + (z.k[target] ?? 1) * (sigmaPct(z, snaps) / 100) * ma;
    const last = col(snaps, 0, z.confirm_days);
    if (last.length === z.confirm_days && last.every(v => v >= trig)) return target;
  }
  return tier;
}

// one step deeper when equity fell enough over the last few days (that day only)
export function breaker(z, snaps, tier) {
  const e = col(snaps, 1, z.fast_days + 1);
  if (e.length < 2 || !e[0]) return { on: false, tier };
  const chg = (e[e.length - 1] - e[0]) / e[0] * 100;
  const on = chg <= z.fast_pct;
  return { on, chg, tier: on ? Math.min(tier + 1, z.mult.length - 1) : tier };
}

export function peakCut(z, snaps, base) {
  let hwm = base;
  for (const s of snaps) hwm = Math.max(hwm, s[0]);
  if (!(hwm > 0)) return { cut: false, mult: 1, hwm: base };
  const cut = base <= hwm * z.dd_trigger;
  return { cut, mult: cut ? z.dd_cut : 1, hwm };
}

// Today's size level. `tier` = the step carried from yesterday. Returns the multiplier on the
// risk per trade and what set it; `next` is the step to carry if v3 buys today.
export function sizeLevel(z, snaps, base, tier) {
  if (!z) return { mult: 1, tier: 0, next: 0, ladderTier: 0, breaker: false, peak: false };
  const t1 = ladder(z, snaps, base, tier);              // the daily check
  const t2 = ladder(z, snaps, base, t1);                 // checked again when an entry is sized
  const br = breaker(z, snaps, t2);
  const pc = peakCut(z, snaps, base);
  return { mult: z.mult[br.tier] * pc.mult, tier: t1, next: br.tier, ladderTier: t2, step: br.tier,
           breaker: br.on, chg5: br.chg, peak: pc.cut, hwm: pc.hwm, stepMult: z.mult[br.tier] };
}

// Plain words for the level, like the Shadow tab's
export function levelWords(lv) {
  const m = lv.mult;
  const name = m >= 0.999 ? 'full size' : `${Math.round(m * 1000) / 10}% size`;
  const why = [];
  if (lv.step > 0 && !lv.breaker) why.push('closed results are below their recent average');
  if (lv.breaker) why.push('the book fell sharply over the last few days');
  if (lv.peak) why.push('closed results are well below their peak');
  return { name, why };
}
