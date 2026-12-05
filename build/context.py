"""
Per-bar context for Trade Sim episodes: point-in-time only.

Every value attached to a row dated t is computed from rows dated <= t.
Rolling windows only look back; cross-sectional values (breadth, RS rating,
sector rank) use only that date's rows; nothing is normalised over the
whole history. tests/test_episodes.py proves it by recomputing everything
with the data cut off at t and comparing.

The data folder is read, never written.
"""

from __future__ import annotations

import os

import numpy as np
import pandas as pd

FLOOR = 1e7                                   # Rs 1 crore: 50-day avg traded value
MA_LENS = (20, 50, 150, 200)
RS_LAGS = (63, 126, 189, 252)                 # 3 / 6 / 9 / 12 months
RS_WEIGHTS = (0.4, 0.2, 0.2, 0.2)
RS_MIN_UNIVERSE = 30                          # fewer liquid stocks that day -> no RS
SECTOR_MIN_MEMBERS = 5
REGIMES = ("Strong Up", "Up", "Choppy", "Down")
CONTEXT_COLS = ["ma20", "ma50", "ma150", "ma200", "hi52", "lo52", "atr", "rv", "v50",
                "rs", "srank", "sn", "lk", "gap"]


# ─── inputs ──────────────────────────────────────────────────────────────────

def load_inputs(data_dir: str, cutoff=None) -> dict:
    """Stocks only (no ETFs / InvITs / REITs), sorted by symbol then date.
    `cutoff` drops every row after that date: used by the look-ahead test."""
    cols = ["date", "symbol", "raw_symbol", "series", "open", "high", "low", "close",
            "volume", "value"]
    px = pd.read_parquet(os.path.join(data_dir, "prices_adjusted.parquet"), columns=cols)
    kind = pd.read_parquet(os.path.join(data_dir, "instruments.parquet"))
    stocks = set(kind.loc[kind["kind"] == "stock", "symbol"])
    px = px[px["symbol"].isin(stocks)]
    idx = pd.read_parquet(os.path.join(data_dir, "indices.parquet"), columns=["date", "index", "close"])
    nifty = idx[idx["index"] == "NIFTY 50"][["date", "close"]].sort_values("date")
    if cutoff is not None:
        t = pd.Timestamp(cutoff)
        px = px[px["date"] <= t]
        nifty = nifty[nifty["date"] <= t]
    for c in ("symbol", "raw_symbol", "series"):
        px[c] = px[c].astype("category").cat.remove_unused_categories()
    px = px.sort_values(["symbol", "date"], kind="stable").reset_index(drop=True)
    sectors = pd.read_csv(os.path.join(data_dir, "sectors.csv"),
                          usecols=["symbol", "name", "sector", "sector_basis"])
    suspects = pd.read_parquet(os.path.join(data_dir, "data_suspects.parquet"),
                               columns=["symbol", "date"])
    return {"px": px, "nifty": nifty.reset_index(drop=True), "sectors": sectors,
            "suspects": suspects}


def _bounds(codes: np.ndarray):
    starts = np.flatnonzero(np.r_[True, codes[1:] != codes[:-1]])
    return starts, np.r_[starts[1:], len(codes)]


# ─── market-level tables (one row per Nifty session) ─────────────────────────

def market_table(nifty: pd.DataFrame) -> pd.DataFrame:
    c = nifty["close"].astype(float)
    s50 = c.rolling(50, min_periods=50).mean()
    s200 = c.rolling(200, min_periods=200).mean()
    strong = (c > s50) & (s50 > s200) & (s50 > s50.shift(10))
    up = (c > s50) & (c > s200)
    down = (c < s50) & (s50 < s200)
    regime = np.select([strong, up, down], [0, 1, 3], default=2)
    regime = np.where(s200.isna(), -1, regime)            # not enough history
    return pd.DataFrame({"date": nifty["date"].values, "nifty": c.values,
                         "nifty_chg": (c / c.shift(1) - 1).values * 100,
                         "regime": regime.astype(np.int8)})


# ─── per-stock and cross-sectional context ───────────────────────────────────

def compute(inputs: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(feat, market). feat = one row per stock per traded session with the
    price columns plus CONTEXT_COLS, n (bar number within the stock) and
    N (the stock's bar count: selection only, never context). market = one
    row per Nifty session: nifty, nifty_chg, regime, breadth."""
    px = inputs["px"]
    rows = len(px)
    o, h, l, c = (px[k].to_numpy(np.float64) for k in ("open", "high", "low", "close"))
    v = px["volume"].to_numpy(np.float64)
    val = px["value"].to_numpy(np.float64)
    starts, ends = _bounds(px["symbol"].cat.codes.to_numpy())

    f32 = {k: np.full(rows, np.nan, np.float32)
           for k in ("ma20", "ma50", "ma150", "ma200", "hi52", "lo52", "atr", "rv")}
    v50 = np.full(rows, np.nan)
    wret = np.full(rows, np.nan)
    ret63 = np.full(rows, np.nan)
    above50 = np.zeros(rows, bool)
    has50 = np.zeros(rows, bool)
    n = np.zeros(rows, np.int32)
    N = np.zeros(rows, np.int32)

    for a, b in zip(starts, ends):
        cs = pd.Series(c[a:b])
        k = b - a
        n[a:b] = np.arange(k)
        N[a:b] = k
        for w in MA_LENS:
            m = cs.rolling(w, min_periods=w).mean().to_numpy()
            f32[f"ma{w}"][a:b] = m
            if w == 50:
                has50[a:b] = ~np.isnan(m)
                above50[a:b] = c[a:b] > m
        f32["hi52"][a:b] = pd.Series(h[a:b]).rolling(250, min_periods=250).max().to_numpy()
        f32["lo52"][a:b] = pd.Series(l[a:b]).rolling(250, min_periods=250).min().to_numpy()
        pc = np.r_[np.nan, c[a:b - 1]]
        tr = np.fmax(h[a:b] - l[a:b], np.fmax(np.abs(h[a:b] - pc), np.abs(l[a:b] - pc)))
        f32["atr"][a:b] = pd.Series(tr).ewm(alpha=1 / 14, adjust=False, min_periods=14).mean().to_numpy()
        vm = pd.Series(v[a:b]).rolling(50, min_periods=50).mean().shift(1).to_numpy()
        with np.errstate(divide="ignore", invalid="ignore"):
            f32["rv"][a:b] = np.where(vm > 0, v[a:b] / vm, np.nan)
        v50[a:b] = pd.Series(val[a:b]).rolling(50, min_periods=50).mean().to_numpy()
        acc = np.zeros(k)
        for lag, wt in zip(RS_LAGS, RS_WEIGHTS):
            r = np.full(k, np.nan)
            if k > lag:
                r[lag:] = c[a + lag:b] / c[a:b - lag] - 1
            acc = acc + wt * r
            if lag == 63:
                ret63[a:b] = r
        wret[a:b] = acc

    # session gaps: Nifty trading days the stock skipped before this row
    cal = inputs["nifty"]["date"].to_numpy()
    dates = px["date"].to_numpy()
    pos = np.searchsorted(cal, dates)
    gap = np.zeros(rows, np.int16)
    for a, b in zip(starts, ends):
        if b - a > 1:
            gap[a + 1:b] = np.clip(np.diff(pos[a:b]) - 1, 0, None)
    del pos, v, val

    # breadth: share of stocks (with 50 bars) closing above their 50 DMA
    bd = pd.DataFrame({"date": dates, "has": has50, "above": above50 & has50})
    bd = bd[bd["has"]].groupby("date")["above"].mean() * 100

    # RS rating: weighted return as a 1-99 percentile of that day's liquid universe
    rs = np.full(rows, np.nan, np.float32)
    di = pd.factorize(dates, sort=True)[0]
    order = np.argsort(di, kind="stable")
    ds, de = _bounds(di[order])
    for a, b in zip(ds, de):
        ix = order[a:b]
        w = wret[ix]
        have = ~np.isnan(w)
        liq = have & (v50[ix] >= FLOOR)
        if liq.sum() < RS_MIN_UNIVERSE:
            continue
        ref = np.sort(w[liq])
        p = np.searchsorted(ref, w[have], side="right") / len(ref)
        rs[ix[have]] = np.clip(np.round(99 * p), 1, 99)
    del wret, order

    # sector rank: median 3-month return of liquid members, min 5 members
    sec_map = inputs["sectors"].set_index("symbol")["sector"]
    sym = px["symbol"].astype(str).to_numpy()
    sector = pd.Series(sym).map(sec_map).to_numpy(dtype=object)
    use = (v50 >= FLOOR) & ~np.isnan(ret63) & pd.notna(sector)
    sm = pd.DataFrame({"d": di[use], "s": sector[use], "r": ret63[use]})
    agg = sm.groupby(["d", "s"])["r"].agg(["median", "size"])
    agg = agg[agg["size"] >= SECTOR_MIN_MEMBERS].reset_index()
    agg["rank"] = agg.groupby("d")["median"].rank(ascending=False, method="min")
    agg["count"] = agg.groupby("d")["s"].transform("size")
    key = pd.MultiIndex.from_arrays([di, sector])
    look = pd.MultiIndex.from_arrays([agg["d"].to_numpy(), agg["s"].to_numpy(dtype=object)])
    hit = look.get_indexer(key)
    srank = np.where(hit >= 0, agg["rank"].to_numpy()[hit], np.nan).astype(np.float32)
    sn = np.where(hit >= 0, agg["count"].to_numpy()[hit], np.nan).astype(np.float32)
    del key, look, hit, sym, sm, ret63

    feat = px                                   # built in place: no second copy
    del feat["volume"], feat["value"]
    for k2, arr in f32.items():
        feat[k2] = arr
    feat["v50"] = v50
    feat["rs"] = rs
    feat["srank"] = srank
    feat["sn"] = sn
    feat["lk"] = (o == h) & (h == l) & (l == c)
    feat["gap"] = gap
    feat["n"] = n
    feat["N"] = N
    feat["sector"] = pd.Categorical(sector)

    market = market_table(inputs["nifty"])
    market["breadth"] = market["date"].map(bd).to_numpy()
    return feat, market
