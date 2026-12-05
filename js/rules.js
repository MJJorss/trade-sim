// Sizing and rule-break checks. Every number comes from the rules card (game.rules), never from here.

export const BREAK = {
  gate_buy: 'Bought with the hold gate closed',
  buys_off: 'Bought with new buys off',
  held_gate: 'Held through a gate close',
  off_list: 'Bought off the list',
  size: 'Size above v3\'s',
  stop_widened: 'Stop widened',
  stop_removed: 'Stop removed',
  added: 'Added to a held stock',
  slots: 'Too many positions',
  sector: 'Too many in one sector',
  missed_p2: 'Missed Phase 2 exit',
  gap_risk: 'Gap risk',               // a note, not a break
};
export const NOTES = new Set(['gap_risk']);
const NO_SECTOR = new Set(['', 'UNKNOWN']);

// v3's stop distance in % for stock t on shown day i: the list's own figure when the stock is
// listed that day, else the rules card's multiple of ATR(14), kept inside its floor and cap.
export function stopPct(game, t, i) {
  const x = game.list(i - game.lead).find(y => y.t === t);
  if (x && x.sp != null) return x.sp;
  const p = game.rules, st = game.stock(t);
  const c = st.c[i], atr = st.atr[i];
  if (!(c > 0) || !(atr > 0)) return p.stop_floor_pct;
  return Math.min(p.stop_cap_pct, Math.max(p.stop_floor_pct, p.stop_atr_mult * atr / c * 100));
}

// Shares v3 would buy: risk % of NAV over (entry − stop), cut so heat stays inside the cap and cash covers it.
export function v3Qty(rules, nav, heat, cash, entry, stop, costPct = 0.0015) {
  const per = entry - stop;
  if (!(per > 0) || !(entry > 0)) return 0;
  const budget = Math.min(nav * rules.risk_pct / 100, Math.max(0, nav * rules.heat_cap_pct / 100 - heat));
  return Math.max(0, Math.min(Math.floor(budget / per), Math.floor(cash / (entry * (1 + costPct)))));
}

// Breaks for a buy that fills. ctx: { rules, gate (state the buyer saw), onList, held, nav, heatBefore,
// qty, ref (the price the order was placed at), stop, posCount (before), sector, sectorCount (before) }
export function buyBreaks(ctx) {
  const p = ctx.rules, out = [];
  if (!ctx.gate.hold) out.push(['gate_buy', 'The Midcap was below its 21-day average']);
  else if (!ctx.gate.buys) out.push(['buys_off', 'The Super Indicator was not bullish']);
  if (!ctx.onList) out.push(['off_list', 'Not on the day\'s list (top 12 shown)']);
  if (ctx.held) out.push(['added', 'v3 never adds to a position']);
  const per = ctx.ref - ctx.stop;
  const risk = ctx.qty * per;
  const tol = Math.max(per, 0);                                     // one share of rounding allowed
  const riskCap = ctx.nav * p.risk_pct / 100, heatCap = ctx.nav * p.heat_cap_pct / 100;
  if (risk > riskCap + tol) out.push(['size', `Risk ${(risk / ctx.nav * 100).toFixed(2)}% of NAV, v3 risks ${p.risk_pct}%`]);
  else if (ctx.heatBefore + risk > heatCap + tol) {
    out.push(['size', `Heat ${((ctx.heatBefore + risk) / ctx.nav * 100).toFixed(2)}% after the buy, cap ${p.heat_cap_pct}%`]);
  }
  if (!ctx.held && ctx.posCount + 1 > p.slots) out.push(['slots', `${ctx.posCount + 1} positions, v3 holds at most ${p.slots}`]);
  if (!ctx.held && !NO_SECTOR.has(ctx.sector) && ctx.sectorCount + 1 > p.sector_cap) {
    out.push(['sector', `${ctx.sectorCount + 1} in ${ctx.sector}, v3 allows ${p.sector_cap}`]);
  }
  return out;
}

export const countsForSector = s => !NO_SECTOR.has(s);
