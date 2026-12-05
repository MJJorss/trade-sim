# build_episodes.py — code approach (for MJ's review before anything runs)

> **Superseded by spec v1.2 (5 Dec 2026).** The single-stock episodes were built and passed every test, then retired when MJ chose Market mode. `build/build_games.py` replaces `build_episodes.py`; `build/context.py` (per-bar context), the anonymisation rules in section 6 and the look-ahead test method carry over. Kept as the record of those decisions.

Build step 2 of SPEC.md. Status: **approved by MJ and built** (5 Dec 2026). Where the build differs from the first proposal, it says **[as built]**.

## 1. What it does, in one paragraph

It reads the local data folder (path given on the command line, never written to), picks about 2,000 random stock windows of 370 trading days, turns each into an anonymised episode (no name, no dates, no real prices), and writes them into this repo as `data/episodes/` (playable) and `data/reveal/` (the answers, fetched only after an episode ends). A unit test proves that no per-bar number uses information from a later day.

## 2. Inputs (all read-only, from the data folder)

| File | Used for |
|---|---|
| `prices_adjusted.parquet` | Daily OHLC + traded value, 2006 – 23 Oct 2026, 3,982 symbols, renames joined, splits/bonuses/demergers adjusted, delisted stocks kept |
| `indices.parquet` | Nifty 50 (regime, rebased ticker) and the trading-day calendar |
| `instruments.parquet` | Keep stocks only (drops 219 ETFs that pass the liquidity floor) |
| `data_suspects.parquet` | 231 flagged events (unapplied arrangements, bad prints): an episode touching one is skipped |
| `sectors.csv` | Sector label (NSE's current 22 names; ~96% coverage of usable stocks, rest = "Unknown") |

The data folder path is a command-line argument, so the repo holds **no local paths and no reference to any other repo**.

## 3. Episode shape

```
|<-- warm-up 252 -->|<----- lead-in 250 ----->|<-- play 120 -->|
   not shown          shown at start, D-249..D0    D+1..D+120
   (only so MAs exist
    from the first bar)
```

- **D0** = the decision point, the last lead-in bar.
- The warm-up bars are never sent to the tablet. They exist so the 200-day MA, 52-week high/low and RS already have values on the first bar you see. **[as built]** 252 bars, not 200: the 12-month RS return and the 52-week high need 252 and 250 bars, so 200 would have left the first ~50 lead-in bars without them.

## 4. Which windows qualify (all from the spec unless marked *)

A (stock, D0) pair qualifies when:

1. The stock is a stock (not an ETF, InvIT or REIT).
2. There are 502 bars before and including D0 (warm-up + lead-in) and 120 bars after it. **[as built]** (proposal said 450). The data starts in Jan 2006, so the first possible D0 is in Jan 2008: **2007 has no episodes**.
3. **Liquidity floor:** the 50-day average traded value at D0 is at least ₹1 crore (nominal rupees, as in the spec).
4. **No gap longer than 5 trading days** anywhere in the window (a gap = Nifty trading days the stock did not trade).
5. *The stock trades in the **EQ** series at D0. Later bars may be BE/BZ (the stock is still priced), but you are never offered an entry in a trade-for-trade series. This matches how your other research treats entries.
6. *The window contains no flagged suspect event.

Measured on the copied data: **3.26 million qualifying pairs across 2,182 stocks**, including **380 stocks that later stopped trading**. Per year of D0:

| 2007 | 2008 | 2009 | 2010 | 2011 | 2012 | 2013 | 2014 | 2015 | 2016 |
|---|---|---|---|---|---|---|---|---|---|
| 18k / 447 | 79k / 529 | 91k / 613 | 148k / 804 | 107k / 664 | 105k / 610 | 95k / 571 | 138k / 785 | 156k / 862 | 169k / 951 |

| 2017 | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| 196k / 1,062 | 190k / 1,059 | 145k / 800 | 174k / 912 | 237k / 1,236 | 246k / 1,292 | 262k / 1,379 | 310k / 1,585 | 298k / 1,508 | 97k / 1,334 |

(pairs / stocks; 2007 starts in November because of the 450-bar history need, and 2026 stops in April because 120 play bars must follow.)

## 5. Sampling (fixed seed, so the same 2,000 come out every time)

- **Spread across years:** an equal quota per calendar year of D0, about 100 each; 2007 and 2026 get a share in proportion to the months they cover. Without a quota, 2021–25 would dominate because more stocks traded then.
- Within a year, pairs are drawn uniformly at random.
- *At most **3 episodes per stock**, at least 250 bars apart, so no stock becomes recognisable and long-listed stocks don't crowd out the rest.
- The 2,000 are then shuffled, numbered `e0001`…`e2000` and written 100 per chunk. The number says nothing about the stock or the year.

## 6. Anonymisation

| Item | Treatment |
|---|---|
| Name | Random pseudo-ticker, e.g. `STK·4821` (unique, not derived from the symbol) |
| Prices | × (base ÷ first lead-in close), rounded to ₹0.05. **Base is log-uniform ₹100 – ₹3,000** (spec v1.1 said ₹50 – ₹3,000; see decision B) |
| Volume | Only the multiple of its own 50-day average. Raw volume and traded value are never written (price × volume would reveal company size) |
| Dates | None. Bars are D-249…D+120. A `wk` week number lets the app draw weekly candles |
| Nifty | Rebased to 100 at the first lead-in bar, plus day % change |
| Sector | Label only |

**Look-ahead trap avoided in the base price.** An easy fix for tiny prices would be to redraw the base whenever the window later falls below ₹10. That would leak the future: a low starting price would then tell you the stock does not crash. So the base is drawn once, from the seed, without looking at later bars, and the floor is ₹100 instead.

**[as built]** If the drawn base lands within ±5% of the stock's real first lead-in close, it is multiplied by 1.25 (or divided, if that would pass ₹3,000), so no episode ever shows near-real prices. This uses only the first lead-in bar, which is in the past.

## 7. Per-bar context (every value uses only that day and earlier)

| Field | How it is computed |
|---|---|
| MAs 20/50/150/200 | Simple averages of adjusted close, on the stock's full history, then rescaled |
| `hi_52w`, `lo_52w` | Highest high / lowest low of the last 250 bars, rescaled |
| `atr14` | 14-bar Wilder ATR, rescaled |
| `rv` | Volume ÷ average volume of the previous 50 bars |
| `lk` | 1 if O = H = L = C (locked circuit), checked on unrounded prices |
| `mkt_regime` | Nifty vs its 50/200 DMA. **Strong Up**: close > 50 DMA > 200 DMA and the 50 DMA higher than 10 days ago · **Up**: close above both DMAs otherwise · **Down**: close < 50 DMA < 200 DMA · **Choppy**: everything else |
| `breadth` | % of all stocks that traded that day (with 50 bars of history) closing above their own 50 DMA |
| `rs_rating` | Weighted return 0.4 × 3-month + 0.2 × 6-month + 0.2 × 9-month + 0.2 × 12-month (63/126/189/252 bars), as a 1–99 percentile against the **liquid universe that day** (stocks passing the ₹1 Cr floor with 252 bars of history) |
| `sector_rs_rank` | Each sector's **median** 3-month return among liquid stocks that day, ranked 1 = strongest. Sectors with fewer than 5 liquid members that day are not ranked (shown as "–"); "Unknown" is never ranked |
| `nifty_rb`, `nifty_chg` | Rebased Nifty close and its day % change |
| `wk` | Calendar week number, counted from the episode start |

Cross-sectional fields (breadth, RS, sector rank) are computed once for every trading day from a dates × stocks table, then looked up per episode bar. That fits in about 300 MB of memory and should run in a few minutes.

## 8. Output files (in this repo)

```
data/episodes/index.json          chunk list, episode count, seed, build date, data fingerprint
data/episodes/chunk_000.json      100 episodes each, column arrays (compact)
data/reveal/e0001.json            one per episode, fetched only after the episode ends
```

**Playable episode** (keys only, no symbol, date or real price anywhere):
`id, ticker, sector, bars: {o, h, l, c, rv, ma20, ma50, ma150, ma200, hi52, lo52, atr, lk, wk, regime, breadth, nifty_rb, nifty_chg, rs, sector_rank}`, with the lead-in/play split at index 249.

**Reveal file:** symbol (as traded then and today), company name (repo universe, then NSE's listed / delisted / symbol-change lists), real dates of D-249, D0 and D+120, scale factor and base price, and up to 60 bars **after** the episode (rescaled) for the report card's "what the stock did next".

Size: about 50 KB per episode, so ~5 MB per chunk and ~100 MB in total. GitHub Pages compresses it in transit (about 3–4× smaller).

## 9. Tests (run before any episode is committed)

1. **Look-ahead test (required by the spec).** For 200 random (stock, day t) pairs, every context field is computed twice: from the full history, and from all data (stock, universe and Nifty) cut off at day t. They must be identical. A second check rebuilds 5 whole episodes with all data cut at D0 and confirms the lead-in bars are byte-for-byte the same.
2. **Anonymisation test.** Scans every playable chunk for any symbol, company name, ISIN, date pattern, or a price equal to a real price at the same bar. Must find nothing.
3. **Rule tests.** Every episode meets section 4 (bar counts, gaps, floor at D0, EQ at D0, stock only, no suspects); at most 3 per stock, 250 bars apart; year quotas met.
4. **Reproducibility.** Two runs with the same seed give identical files.

## 10. Known limits (accepted for v1, stated so they aren't surprises)

- **Survival within the window.** Every episode has 120 play bars, so the stock never delists mid-episode. A player can't lose to a suspension or delisting, though the stock can still collapse. Allowing mid-episode delisting would need a "frozen position" mechanic, left for later.
- **Sector labels are today's,** not what NSE called the company at the time (about 4% are Unknown).
- **The liquidity floor is nominal.** ₹1 crore in 2008 was worth more than ₹1 crore today, so early years are slightly stricter. That is harmless for a game.
- **Recent IPOs are excluded** by the 450-bar history need (187 stocks). Without the warm-up they would qualify, but their MA lines would start part-way through the chart.

## 11. Choices where I departed from or added to the spec — say if you disagree

| | Choice | Why |
|---|---|---|
| A | 252-bar warm-up before the lead-in **[as built; proposed 200]** | So every MA, 52-week and RS value exists from the first bar shown |
| B | Base price ₹100 – ₹3,000 (spec v1.1: ₹50 – ₹3,000) | Lower floor without redrawing, avoiding the look-ahead trap above |
| C | EQ series required at D0 | No entries offered in trade-for-trade series |
| D | Max 3 episodes per stock, 250 bars apart | Avoids repeat stocks and recognisable charts |
| E | RS and sector rank measured against the liquid universe; breadth against all stocks | RS among untradeable penny stocks is meaningless; breadth is a whole-market measure |
| F | Sector strength = median member return, min. 5 members | One stock's spike can't make its sector "No. 1" |

## 12. After your OK

1. Write `build/context.py`, `build/build_episodes.py`, `build/tests/` and run the tests.
2. Generate the episodes, then **spot-check 10 by hand** (SPEC build step 3) and show you the results before committing any episode files.
