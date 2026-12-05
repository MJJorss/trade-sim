# Trade Sim — Specification v1.2

Owner: MJ · Status: v1.2 Market mode approved by MJ (5 Dec 2026) · Date: 5 Dec 2026
Replaces: spec v1.1 where section 00 says so; everything else in v1.1 still applies
Visual target: the Market-mode mockup, kept on MJ's laptop and not in this repo because it shows v3's rules. The v1.1 single-stock mockup stays in `design/` for its order ticket and chart details.

## 00. v1.2 — Market mode (MJ's decisions, 5 Dec 2026)

The game becomes a simulation of trading with MJ's own system, v3: **one game = 120 real trading days of the whole market**, replayed day by day.

| | v1.1 | v1.2 |
|---|---|---|
| Game unit | One stock, 250 lead-in + 120 play bars | **Market window**: 250 days of history, then 120 play days; 100 games, start dates spread over mid-2013 to 2026 |
| What you trade | The one stock | **v3's own list for each day**, shown on the right as cards with mini charts, v3 rank, RS tier and stop distance; tap to open, Buy for a ticket pre-filled with v3's size and stop. Several positions at once (v3's slot and sector limits) |
| Market context | Nifty regime, breadth | **Midcap index candles with its 21-day average** (close from the gate, day shape from a closely matching midcap index); days below it shaded red. **Sector strength strip**: top sectors by median 20/60-day return vs the Midcap, with a table of all sectors and each stock's sector rank. Two gate pills: *Hold gate* and *New buys*. When the hold gate is closed the gate bar turns red and says v3 sells everything at that close |
| Entry | Market / Limit / SL-M on the next bar | **Buy at close** (where v3 buys) plus the v1.1 order types for later days |
| Rule breaks | v1.1 list | Buying with a gate closed, holding through a gate close, size or stop beyond v3's, slots / sector cap, missed Phase 2 exit (the v1.1 list is replaced) |
| Chart | 1D / 1W | + **zoom in / out** (buttons, wheel, pinch), drag to pan, Fit |
| Help | none | **How to play** screen, also shown on first launch |
| End of game | Reveal | Report card against **v3's own book on the same days**, then the reveal (real dates and names) |
| Data privacy | Anonymised JSON | Anonymised **and encrypted**: every game file is AES-256-GCM, key from MJ's passphrase (PBKDF2-SHA256). The public repo holds only the app and sealed files. The rules card is encrypted too |
| Builder | `build_episodes.py` | `build/build_games.py`, fed by files MJ makes privately on the laptop (v3's daily list, gates and own book). The repo holds no v3 parameters |

Retired: the 2,000 single-stock episodes (never published). Sections 4–6 below describe v1.1 and are superseded where this table differs; anonymisation (random base price, ₹0.05 ticks, no dates, rebased index, volume only as a multiple of its average) is unchanged.

## 0. What changed from v1, and why

The v1 game logic is sound. The gaps were in how closely the screen and the order flow match a real broker terminal (Kite, TradingView, Dhan). Each change below is small on its own.

| # | Area | v1 | v1.1 | Why |
|---|---|---|---|---|
| 1 | Order types | Market only (next open) | **Market, Limit, SL-M buy** (breakout trigger). The stop is a live SL-M sell order. Optional target, cancelled with the stop as a pair (OCO) | Real terminals have these. A limit caps a gap-up entry; SL-M is how breakouts are really bought |
| 2 | Gap at entry | Not covered | If the fill price is at or below the stop, the buy is **cancelled**. Rule checks use the price MJ chose; a gap that raises the real risk is shown as a "Gap risk" note, not a break | Scores the decision, not luck |
| 3 | Locked circuit | Not covered | A bar with O = H = L = C fills **nothing** that day; the stop stays pending | Real NSE behaviour: a stop does not fill on a locked lower circuit |
| 4 | Broker checks (RMS) | None | Orders get an ID and a status (OPEN / COMPLETE / CANCELLED / REJECTED + reason). Rejected when cash is short (market orders block LTP + 2%, like a broker) | Every broker does this |
| 5 | Right panel | "Market depth-style" | **Quote panel**: LTP, change, O/H/L, prev close, 52-week high/low, % from 52-week high, ATR(14), rel. volume, RS, sector rank. **No fake bid/ask ladder** | Daily data has no order book; an invented depth ladder would mislead |
| 6 | Chart | Candles, MAs, volume, entry/stop lines | + OHLC legend and crosshair, bar labels (D-12, D+37) instead of dates, LTP price line, buy/sell markers, **draggable stop line**, target line, **1D / 1W** toggle, alert lines | Standard TradingView / Kite chart behaviour |
| 7 | Replay | Play / pause / step / skip | + **auto-pause** on fill, stop, target and alert; keyboard shortcuts | At 0.5 s per bar you would otherwise miss a fill |
| 8 | Header | Regime, breadth | + **rebased Nifty ticker** (level rebased to 100, plus day % change) | Kite shows the index top-left. The real Nifty level would give away the date |
| 9 | Prices | First close = 100 | First lead-in close = **random base price** (seeded, ₹50 – ₹3,000), all prices rounded to **₹0.05 ticks** | Every stock at 100 looks fake. Still anonymised; the scale factor goes in the reveal file |
| 10 | Costs | Flat 0.1% per side | **Itemised delivery charges** (STT, exchange, SEBI, stamp duty, GST, DP) with a contract-note breakdown. Flat 0.1% kept as a setting | Real P&L statements show charges line by line |
| 11 | Funds | Equity only | Funds line: cash, used, equity, realised and unrealised P&L | Kite "Funds" |
| 12 | Journal | Stats | + optional setup tag and one-line reason at entry, chart snapshot at entry and exit, MAE / MFE in R, profit factor, avg win / avg loss, streaks, days held, tradebook CSV | Real journals (Kite Console, Tradervue) |
| 13 | Offline / app | Chart library from CDN | Library **copied into the repo**; PWA manifest + service worker; installs to the tablet home screen and opens full-screen landscape | A CDN script fails the "works offline" acceptance check |
| 14 | Tablet | Landscape layout | Touch targets ≥ 44 px; portrait uses a bottom-sheet order ticket (like the Kite app); drag and pinch on the chart | Usable with fingers |

## 1. Purpose (unchanged)

A mock trading game that replays real historical NSE stocks, anonymised, one daily candle at a time. MJ trades them with a practice account to test **discipline and risk control**, not just profit. Version 1 tracks rule breaks. Version 2 (later) adds a comparison against the v3 system rules.

## 2. Isolation (hard rule, unchanged)

- New repo `trade-sim` in MJ's existing GitHub account (`MJJorss`). **No GitHub Actions, no secrets, no references** to MJ's other trading repos.
- Hosting: GitHub Pages on `trade-sim` (static site).
- The build script **reads a copy** of daily price data. It must never write to, move or modify any existing data folder or repo.
- Claude Code on MJ's laptop handles all commits and pushes.

## 3. Architecture

```
[laptop, one-time]  build_episodes.py  →  /data/episodes/*.json  →  git push
[tablet browser]    index.html + app.js (PWA)  →  loads one episode at a time
```

- No server, no database, no paid service.
- Charting: **TradingView Lightweight Charts** (free, Apache 2.0). **Changed:** pin one version (v5.x) and copy the file into `/vendor/` instead of loading it from a CDN. Keep the TradingView attribution on the chart (the licence NOTICE asks for it; v5's default `attributionLogo` does this).
- **New:** `manifest.json` (`display: fullscreen`, `orientation: landscape`, dark theme colour) and `sw.js` service worker. The worker caches the app shell, the vendor file and each episode chunk once fetched. It **never pre-caches `/data/reveal/`**, so reveal data cannot sit in browser storage before an episode ends. If the tablet is offline when an episode ends, the reveal is queued and shown when it is next online.
- Game state (account, orders, journal, settings) is saved in browser `localStorage`, with **Export / Import backup (JSON)** buttons so data survives a browser reset. An in-progress episode is saved after every bar, so closing the tab does not lose a trade.

## 4. Data and episode builder (`build_episodes.py`)

**Input:** a local copy of daily OHLCV for the NSE universe. Include **delisted stocks** where available (survivorship bias). Also needed:
- Nifty 50 daily series
- sector mapping per stock (from NSE industry classification)

Claude Code asks MJ for the data path before building.

**Episode selection (unchanged)**
- Random stock and random start date. Use a fixed random seed so episodes can be reproduced.
- Each episode needs 250 lead-in bars plus 120 play bars, with no gaps longer than 5 trading days.
- Liquidity floor: the 50-day average traded value at the decision point must be at least ₹1 crore.
- Target about 2,000 episodes, saved in chunks of 100 per file. Spread start dates across all years in the data.

**Anonymisation (changed)**
- Rescale all OHLC so the first lead-in close = a **random base price** drawn per episode from the seeded generator (log-uniform, ₹50 – ₹3,000). Round every rescaled price to the nearest ₹0.05.
- Volume is shown as a multiple of its own 50-day average.
- Bars carry **no dates**. They are labelled by position: lead-in bars D-249 … D0, play bars D+1 … D+120. A `wk` field (week number counted from the start of the episode) lets the app draw weekly candles without dates.
- Nifty is stored **rebased** (= 100 on the first lead-in bar) with its daily % change. The real index level is never stored in the playable file.
- Pseudo-ticker per episode, e.g. `STK·4821` (random, not derived from the symbol).
- The episode JSON stores **no symbol, no dates and no real prices** in the playable fields.
- The reveal data (symbol, company name, real start/end dates, price scale factor, base price) is saved in **separate files** (`/data/reveal/<episode_id>.json`). The app fetches them only after the episode ends.

**Per-bar context (point-in-time only, never uses future bars)**

| Field | Definition |
|---|---|
| `mkt_regime` | Label from Nifty vs its 50 & 200 DMA: Strong Up / Up / Choppy / Down |
| `breadth` | % of universe stocks above their 50 DMA that day |
| `nifty_rb`, `nifty_chg` | **New.** Rebased Nifty close and its day % change |
| `sector` | Sector name (label only) |
| `sector_rs_rank` | Rank of the sector's 3-month return among all sectors |
| `rs_rating` | Stock's 1–99 percentile of weighted 3/6/9/12-month return vs the universe |
| MAs | 20, 50, 150, 200 SMA, computed on rescaled prices |
| `hi_52w`, `lo_52w` | **New.** Highest high and lowest low of the last 250 bars, rescaled |
| `atr14` | **New.** 14-bar average true range, rescaled |
| `lk` | **New.** 1 if the bar is a locked circuit (O = H = L = C), worked out on **real, unrounded** prices so ₹0.05 rounding cannot create a false lock |
| `wk` | **New.** Week number from the start of the episode |

**Look-ahead test (required):** a unit test confirms that bar *t*'s context is identical whether the history is cut at *t* or continues further. It covers the new fields too.

## 5. Game mechanics

**Account**
- Practice capital ₹10,00,000. The account carries across episodes, one stock per episode.
- Equity = cash + open position marked at the last close.

**Replay**
- The lead-in chart is shown first (cursor at D0). Then one bar is revealed per tick.
- Controls: Play / Pause · Speed 0.5 s, 1 s, 2 s, 4 s per bar · Next Day (step one bar while paused) · Skip (abandon: logged as a skip if no trade was taken; if a position is open, it exits at the next open).
- **New — auto-pause** (on by default): replay pauses when an order fills, the stop or target is hit, an alert line is crossed, or an order is rejected/cancelled.

**Orders**

All orders are CNC (delivery), long only. An order placed after bar *t* is revealed can only fill on bar *t+1* or later, so **nothing ever fills on a candle already seen**.

| Order | Fills on the first bar where | Fill price |
|---|---|---|
| Market buy / sell | next bar | that bar's open |
| Limit buy at L | open ≤ L, or low ≤ L | open if it opened at or below L, else L |
| SL-M buy, trigger T (must be above LTP) | open ≥ T, or high ≥ T | open if it gapped above T, else T |
| Stop (SL-M sell) at S | open ≤ S, or low ≤ S | open if it gapped below S, else S |
| Target (limit sell) at G | open ≥ G, or high ≥ G | open if it gapped above G, else G |

Daily bars hide the order of moves inside a day, so the engine **assumes the worst**:
- Entry and stop both reached inside the same bar → the trade is stopped out on that bar.
- Stop and target both reached inside the same bar → the stop wins.
- Locked bar (`lk` = 1) → nothing fills that day; orders and the stop stay pending.

Validity: market = next bar only. Limit and SL-M = GTC (good till cancelled or episode end) by default; "Day" (one bar) can be picked in the ticket.

Other order rules:
- **Buy needs a stop-loss.** The Buy button stays disabled until a stop below the entry price is set.
- Size calculator: qty = (equity × risk %) ÷ (entry − stop). Entry = LTP for market orders, L for limit, T for SL-M. The default risk % is the setting value; MJ can override the qty.
- **New:** if a buy would fill at or below its stop (a gap down through the stop), the order is cancelled with the reason shown.
- **New:** the order is rejected if cash is short: qty × entry × (1.02 for market orders, 1.00 otherwise) + charges > cash.
- Partial sell (25 / 50 / 100% or custom qty). The stop's quantity follows the remaining position automatically.
- Modify stop: from the ticket, the Positions row, or by **dragging the stop line on the chart**. Raising it is fine; lowering it is allowed but logged as a rule break. The stop must stay below the LTP.
- Add to position is allowed and is checked against the averaging-down rule.
- At the end of the episode an open position is closed at the last close and logged as a "Time exit".
- **New — Orders lifecycle:** each order has an ID (`#000123`), the bar it was placed on, type, side, qty, price/trigger, fill price and status. The open stop shows in the Orders tab as `SL-M SELL · TRIGGER PENDING`, as in Kite's GTT list. A short toast confirms every fill, cancel and reject.

**Costs (changed)**

Setting "Cost model": **Itemised (default)** or Flat 0.1% per side.

Itemised = Indian equity delivery, as charged by a zero-brokerage discount broker. Confirm the current rates before the build; these change from time to time.

| Charge | Buy | Sell |
|---|---|---|
| Brokerage | ₹0 | ₹0 |
| STT | 0.1% | 0.1% |
| Exchange transaction (NSE) | ~0.003% | ~0.003% |
| SEBI fee | ₹10 per crore | ₹10 per crore |
| Stamp duty | 0.015% | — |
| GST | 18% of (brokerage + exchange + SEBI) | same |
| DP charge | — | ~₹15.93 per sell day |

The trade log shows each fill's charges, and the report card shows gross P&L, charges and net P&L, like a contract note.

**Settings (defaults)**

| Setting | Default |
|---|---|
| Starting capital | ₹10,00,000 |
| Max risk per trade | 1% of current equity |
| Max position size | 25% of current equity |
| Cost model | Itemised (flat 0.1% per side available) |
| Auto-pause on events | On |
| Default order validity | GTC |

## 6. Rule-break tracking (v1, timing made explicit)

Each break is logged with its bar label (e.g. D+37), shown live as a small warning toast, and listed in the Rule breaks tab and the report card.

| Rule | Break when | Checked |
|---|---|---|
| Risk limit | Open risk (total qty × (entry − stop)) is more than max risk % of equity | When the order is placed, at the order's entry price |
| Position limit | Position value (total qty × entry) is more than max position % of equity | When the order is placed |
| Stop moved down | Any stop change to a lower price | When the stop is changed |
| Averaging down | A buy added while the LTP is below the average price | When the add is placed |

- A **"Gap risk"** note (not a break) is logged when a fill gaps above the order's entry price and the real risk ends up over the limit.
- A trade counts as a **rule-break trade** if any break was logged between its first entry order and its final exit. All other trades are **clean**.

## 7. User interface — trading-terminal style

Built for a **landscape Android tablet** (designed at 1280 × 800 CSS px), and still works in portrait.

**Visual style**
- Background #0e1117, panels #131722, borders #232a37, main text #d1d4dc, muted text #7c8496.
- Buy blue #4184f3, Sell orange #ff5722. Up / profit #26a69a, down / loss #ef5350 (TradingView candle colours). Warnings amber #f5a623.
- Numbers: a system sans font with **tabular (fixed-width) digits**, so columns line up; prices to 2 decimals; rupees in Indian grouping (₹10,42,300); signs shown on every change (+₹4,120, −0.84%).
- The LTP briefly flashes green or red when it changes, as in Kite.
- Dense, compact layout with no decorative elements. All tap targets at least 44 px high.

**Layout (landscape)**

```
┌──────────────────────────────────────────────────────────────────────┐
│ STK·4821  NSE·EQ  Capital Goods  [Up]  Breadth 62%  NIFTY(rb) 104.3   │
│ +0.42%  D+37               Equity ₹10,42,300  Day P&L +₹4,120  Cash … │
│                                                Open risk 0.8%         │
├────────────────────────────────────────────────┬─────────────────────┤
│ [1D|1W]  Alert line   ·   drag SL to move      │ QUOTE               │
│ O 452.35 H 460.10 L 449.00 C 458.75 +1.42%     │ LTP 458.75 +6.45    │
│ MA20 451.2  MA50 440.8  MA150 421.0  MA200 …   │ O H L · Prev close  │
│                                                │ 52W H/L · from 52WH │
│   CANDLESTICK CHART + MAs + volume pane        │ ATR · Rel vol · RS  │
│   BUY 1,240 @ 452.35 ───── (blue)              │ Sector rank·Regime  │
│   SL 431.00 · −₹26,412 ───── (red, draggable)  ├─────────────────────┤
│   ALERT 470.00 ‑ ‑ ‑ (violet)                  │ [ BUY ][ SELL ]     │
│   ▲ buy / ▼ sell markers · LTP tag on axis     │ Market|Limit|SL-M   │
│                                     D+20  D+40 │ Price · Trigger     │
│                                                │ Stop* · Target      │
│                                                │ Risk % · Qty (auto) │
│                                                │ Value·Charges·Cash  │
│                                                │ Risk ₹10,000 (1.0%) │
│                                                │ · Position … (20.8%)│
├────────────────────────────────────────────────┤                     │
│ Positions (1) | Orders (1) | Trade log | Breaks│                     │
│ Product Instr Qty Avg LTP P&L % Stop Risk R …  │ [ BUY 1,240 · MKT ] │
├────────────────────────────────────────────────┴─────────────────────┤
│ ▶ Play  Next day ⏵  Speed [1 s]  ☑ Auto-pause  Skip ⏭  ━━━━━  37/120 │
└──────────────────────────────────────────────────────────────────────┘
```

The right column (quote + order ticket) runs the full height beside both the chart and the tabs, as in TradingView, so the whole ticket fits on a 1280 × 800 screen without scrolling.

**Chart behaviour**
- Legend top-left: pseudo-ticker, timeframe, O H L C and % change of the bar under the crosshair (the last bar when not hovering), then each MA's value in its line colour.
- Crosshair with price tag on the right axis and bar label (D+37) on the bottom axis. Touch: press and hold to show it.
- Bottom axis shows bar labels only. **Never dates**, not even in tooltips.
- LTP: dotted line with a coloured tag on the price axis.
- Position lines with tags: entry (blue, "BUY 1,240 @ 452.35 +₹7,812"), stop (red, draggable, shows the rupee risk), target (green), pending orders (amber), alert lines (violet).
- ▲ / ▼ markers at each fill.
- **1D / 1W** toggle. Weekly candles are built in the app from **revealed bars only**; the current week is a partial candle. Weekly MAs: 10 and 40 weeks.
- Volume pane below the price pane, up/down tinted.
- Drawing tools in v1: horizontal alert lines only.

**Quote panel (replaces "market depth")** — LTP (large) with change and %, Open, High, Low, Prev close, 52W high, 52W low, % from 52W high, ATR(14), Rel. volume, RS rating, Sector RS rank, Regime.

**Order window behaviour**
- Buy / Sell tabs coloured like Kite (blue header for Buy, orange for Sell).
- Order type: Market · Limit · SL-M. Price and Trigger fields enable to match.
- Typing a stop auto-fills qty from the risk %. Changing the price, trigger, stop or risk % recalculates qty until MJ types a qty by hand.
- Info rows: reference price, order value, estimated charges, cash available.
- A live line shows: `Risk ₹10,000 (1.0%) · Position ₹2,08,000 (20.8%)`. Each part turns amber at 90–100% of its limit and red above it. The order still goes through, but it is logged as a rule break.
- Button text states what will happen: `BUY 1,240 · MKT` / `BUY 1,240 · SL-M 465.00`. Disabled, reading "Set stop-loss first", until a valid stop is set.
- Sell tab: 25 / 50 / 100% buttons or custom qty, market at next open; "Modify stop" field.
- Optional (setting): setup tag (Breakout / Pullback / Base / Other) and a one-line reason saved with the trade.

**Bottom tabs**
- Positions: Product, Instrument, Qty, Avg, LTP, P&L, P&L %, Stop, Risk to SL, R now, [Exit] button. Footer: realised P&L for the episode.
- Orders: open orders first (with [Cancel]), then executed / cancelled / rejected, each with bar label, ID, type, side, qty, price, trigger, fill price, status and reason.
- Trade log: entry and exit bar, qty, avg, exit price, exit reason, charges, net P&L, R, clean / break.
- Rule breaks: bar, rule, detail; Gap-risk notes in grey.

**Keyboard (when a keyboard is attached)** — Space play/pause · → next day · B buy tab · S sell tab · Esc close dialogs.

**Portrait** — chart on top (about 45% of the height), quote strip, then the tabs. Tapping BUY or SELL opens the order ticket as a bottom sheet over the tabs.

**Screens**
1. **Terminal** (above). The main play screen.
2. **Reveal / report card** after each episode:
   - Real stock name and dates.
   - Your entries, exits and stops drawn on the full chart, plus the bars after the episode window if the data has them ("what the stock did after you exited").
   - Tradebook (each fill with charges) and P&L statement: gross, charges, net, in ₹ and R.
   - MAE / MFE of each trade in R.
   - Rule-break list.
3. **Journal & stats:**
   - Equity curve with drawdown shading.
   - Win rate, average R, expectancy, profit factor, avg win / avg loss, largest win / loss, max consecutive losses, average days held, max drawdown.
   - **Clean trades vs rule-break trades** (count, win rate, average R side by side).
   - Skip rate.
   - Results split by market regime label and by setup tag.
   - Export tradebook as CSV.
4. **Settings:** account defaults, cost model, auto-pause, reset account, export/import backup.

## 8. Out of scope for v1

- v3 rule comparison (planned for v2: port the gate, entry and trailing exit into the replay engine)
- Intraday data and intraday tick animation
- Bid/ask depth ladder (daily data has no order book)
- Multiple stocks at once
- Shorting, F&O
- Drawing tools other than horizontal lines (trendlines could come in v2)

## 9. Build plan (Claude Code)

1. Create `trade-sim` repo and enable GitHub Pages. Commit this spec as `SPEC.md`.
2. Write `build_episodes.py` and its look-ahead unit test. **Show MJ the code approach before running it.**
3. Generate episodes and spot-check 10 by hand: anonymisation (base price, ₹0.05 ticks, no dates, rebased Nifty), context values, `lk` flags, no future leakage.
4. Build the terminal UI and replay engine with one sample episode, matched to the mockup. Lightweight Charts copied into `/vendor/`.
5. Add orders (all types in the fill table), RMS checks, costs and rule-break logging. Scripted tests for each row of the fill table and each same-bar rule.
6. Add the reveal screen, journal/stats, and backup export/import.
7. Add the PWA manifest and service worker; test install and offline play on the tablet.
8. MJ play-tests on the tablet, then fix issues.

Estimated effort: about 3 weekends (one more than v1 for order types and the PWA).

## 10. Acceptance checks

- No symbol, date, real price or real Nifty level is visible anywhere before the reveal: screen, chart axes, tooltips, page source, network tab, `localStorage` and the service-worker cache. **Reveal data is fetched only at the end of the episode.**
- Fills always happen on a bar that was not yet visible when the order was placed, at the price given by the fill table.
- Scripted tests pass for: gap through stop, entry and stop in the same bar, stop and target in the same bar, locked circuit bar, buy that would fill below its stop, rejected order for low cash.
- Rule breaks are logged correctly in a scripted test trade (one of each rule, plus one clean trade).
- Itemised charges for a scripted round trip match a hand calculation to the paisa.
- The game installs to the tablet home screen, opens full-screen landscape, works in airplane mode after the first load, and the backup round-trips.
