"""
Build Trade Sim Market-mode games from the local data folder.

    python build/build_games.py --data "<data folder>"                 # asks for the passphrase
    python build/build_games.py --data "<data folder>" --from-cache    # reuse .cache/ features

The passphrase is typed at the prompt (or given in TRADE_SIM_PASS for tests). It is never
written anywhere. The data folder is only read, except that the first build creates
_private/salt.bin there so rebuilds give identical files.

Inputs (data folder): prices_adjusted.parquet and friends (via context.py), names.csv /
sectors.csv, and the game inputs made privately: v3_games, v3_days, v3_gates,
v3_ghost_trades, v3_ghost_equity (.parquet), optional _private/rules_card.json.

Writes, all game content encrypted (AES-256-GCM, key = PBKDF2-SHA256 of the passphrase):
    data/games/index.json     public: format, game ids, KDF salt and rounds (no game data)
    data/games/check.bin      encrypts a known text, so the app can test a passphrase
    data/games/rules.bin      the rules card (if _private/rules_card.json exists)
    data/games/gNNN.bin       playable game: anonymised bars, index + gates, daily lists
    data/reveal/gNNN.bin      fetched only when a game ends: real names, dates, v3's own book
"""

from __future__ import annotations

import argparse
import base64
import getpass
import gzip
import hashlib
import hmac
import json
import os
import sys
import time

import numpy as np
import pandas as pd
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import context  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(REPO, ".cache")
SEED = 20261205
LEAD, PLAY, AFTER = 250, 120, 60
WARM = 260                       # each stock's own bars before the shown window, for the app's indicators
LIST_MAX = 12                    # list stocks shown per day (v3's top ranks)
CAPITAL = 1_350_000
BASE_LO, BASE_HI = 100.0, 3000.0
TICK = 0.05
KDF_ROUNDS = 600_000
MAGIC = b"TSG1"
CHECK_TEXT = b"trade-sim:ok"
TIER = {"HIGH": "H", "LOW": "L", "N/A": "N", "UNRANKED": "U"}


# ─── inputs ──────────────────────────────────────────────────────────────────

def features(data_dir: str, from_cache: bool = False):
    fp, mp = os.path.join(CACHE, "features.parquet"), os.path.join(CACHE, "market.parquet")
    if from_cache and os.path.exists(fp):
        return pd.read_parquet(fp), pd.read_parquet(mp)
    feat, market = context.compute(context.load_inputs(data_dir))
    os.makedirs(CACHE, exist_ok=True)
    feat.to_parquet(fp, index=False)
    market.to_parquet(mp, index=False)
    return feat, market


def load_names(data_dir: str) -> dict:
    frames = [pd.read_csv(os.path.join(data_dir, "sectors.csv"), usecols=["symbol", "name"])]
    extra = os.path.join(data_dir, "names.csv")
    if os.path.exists(extra):
        frames.append(pd.read_csv(extra, usecols=["symbol", "name"]))
    df = pd.concat(frames, ignore_index=True).dropna().drop_duplicates("symbol", keep="first")
    return dict(zip(df["symbol"], df["name"].astype(str)))


def load_game_inputs(data_dir: str) -> dict:
    rd = lambda n: pd.read_parquet(os.path.join(data_dir, n))  # noqa: E731
    g = {k: rd(f"v3_{k}.parquet") for k in ("games", "days", "gates", "ghost_trades", "ghost_equity")}
    rc = os.path.join(data_dir, "_private", "rules_card.json")
    g["rules"] = json.load(open(rc, encoding="utf-8")) if os.path.exists(rc) else None
    return g


# ─── encryption ──────────────────────────────────────────────────────────────

def salt_for(data_dir: str) -> bytes:
    p = os.path.join(data_dir, "_private", "salt.bin")
    if not os.path.exists(p):
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(os.urandom(16))
    with open(p, "rb") as f:
        return f.read()


def derive_key(passphrase: str, salt: bytes) -> bytes:
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt,
                      iterations=KDF_ROUNDS).derive(passphrase.encode("utf-8"))


def seal(key: bytes, name: str, plain: bytes) -> bytes:
    """gzip, then AES-GCM. The nonce is derived from the name and content, so a
    rebuild is byte-identical and a nonce only repeats for identical content."""
    z = gzip.compress(plain, compresslevel=9, mtime=0)
    nonce = hmac.new(key, name.encode() + b"|" + hashlib.sha256(z).digest(), hashlib.sha256).digest()[:12]
    return MAGIC + nonce + AESGCM(key).encrypt(nonce, z, name.encode())


def unseal(key: bytes, name: str, blob: bytes) -> bytes:
    assert blob[:4] == MAGIC, "not a Trade Sim file"
    return gzip.decompress(AESGCM(key).decrypt(blob[4:16], blob[16:], name.encode()))


# ─── helpers ─────────────────────────────────────────────────────────────────

def _num(x, nd=2):
    return None if x is None or not np.isfinite(x) else round(float(x), nd)


def _tick(x):
    return np.round(np.asarray(x, np.float64) / TICK) * TICK


def _dump(obj) -> bytes:
    return json.dumps(obj, separators=(",", ":"), allow_nan=False, ensure_ascii=False).encode("utf-8")


class Stocks:
    """Row lookup into the feature table, one stock at a time."""

    def __init__(self, feat: pd.DataFrame):
        self.feat = feat
        codes = feat["symbol"].cat.codes.to_numpy()
        starts, ends = context._bounds(codes)
        cats = feat["symbol"].cat.categories
        self.span = {str(cats[codes[a]]): (a, b) for a, b in zip(starts, ends)}

    def frame(self, sym: str) -> pd.DataFrame | None:
        if sym not in self.span:
            return None
        a, b = self.span[sym]
        return self.feat.iloc[a:b]


# ─── one game ────────────────────────────────────────────────────────────────

def game(gid, start, end, cal, market, gates, days, ghost_tr, ghost_eq, st: Stocks, names, rng, strict=True):
    """(playable, reveal) for one game. strict=False (look-ahead test on cut data) lets a stock
    with no bars yet stand in as empty arrays."""
    i0 = int(np.searchsorted(cal, np.datetime64(start)))
    assert cal[i0] == np.datetime64(start)
    a, b = i0 - LEAD, i0 + PLAY - 1
    assert a >= 0 and b < len(cal) and cal[b] == np.datetime64(end), (gid, start, end)
    dates = pd.DatetimeIndex(cal[a:b + 1])
    play = dates[LEAD:]

    lst = days[(days["date"] >= play[0]) & (days["date"] <= play[-1]) & (days["rank"] <= LIST_MAX)]
    gt = ghost_tr[ghost_tr["game"] == gid]
    syms = sorted(set(lst["symbol"]) | set(gt["symbol"]))
    tick_ids = rng.choice(np.arange(1000, 10000), size=len(syms), replace=False)
    bases = np.exp(rng.uniform(np.log(BASE_LO), np.log(BASE_HI), size=len(syms)))
    sector_of = (lst.sort_values(["date", "rank"]).drop_duplicates("symbol").set_index("symbol")["sector"].to_dict())
    sector_of.update({s: x for s, x in zip(gt["symbol"], gt["sector"]) if s not in sector_of})
    size_of = lst.drop_duplicates("symbol").set_index("symbol")["cap"].to_dict()

    # Prices go out as whole ticks: the shown window (null on days the stock did not trade) plus the
    # stock's own last WARM bars before it ("w": high, low, close). The app derives the moving averages,
    # 52-week high/low and ATR from them over the stock's own bars, as context.py does. Warm-up bars are
    # older than the first shown bar, so nothing looks ahead.
    stocks, rev_stocks, tmap, scale_of = [], [], {}, {}
    for s, tid, base in zip(syms, tick_ids, bases):
        f = st.frame(s)
        ticker = f"STK·{int(tid)}"
        if f is None:
            if strict:
                raise RuntimeError(f"{gid}: {s} is not in the price copy")
            tmap[s], scale_of[s] = ticker, 1.0
            stocks.append({"t": ticker, "sector": sector_of.get(s) or "UNKNOWN", "size": size_of.get(s) or "",
                           "w": {"h": [], "l": [], "c": []}, **{k: [None] * len(dates) for k in ("o", "h", "l", "c", "rv")},
                           "lk": []})
            continue
        fd = f["date"].to_numpy()
        pos = np.minimum(np.searchsorted(fd, dates.to_numpy()), len(fd) - 1)
        rows = np.where(fd[pos] == dates.to_numpy(), pos, -1)
        if not (rows >= 0).any():
            raise RuntimeError(f"{gid}: {s} has no bar in the shown window")
        first = int(np.argmax(rows >= 0))
        c0 = float(f["close"].iat[rows[first]])
        if 0.95 < base / c0 < 1.05:
            base = base * 1.25 if base * 1.25 <= BASE_HI else base / 1.25
        scale = float(base) / c0
        tmap[s], scale_of[s] = ticker, scale
        w0 = int(np.searchsorted(fd, dates.to_numpy()[0]))            # own bars strictly before the window
        wr = np.arange(max(0, w0 - WARM), w0)
        ri = np.maximum(rows, 0)
        tk = lambda k, r: np.round(f[k].to_numpy(np.float64)[r] * scale / TICK)  # noqa: E731
        o, h, l, c = (tk(k, ri) for k in ("open", "high", "low", "close"))
        h, l = np.maximum.reduce([h, o, c]), np.minimum.reduce([l, o, c])
        wh, wl, wc = (tk(k, wr) for k in ("high", "low", "close"))
        wo = tk("open", wr)
        wh, wl = np.maximum.reduce([wh, wo, wc]), np.minimum.reduce([wl, wo, wc])
        ints = lambda v: [int(x) if r >= 0 else None for x, r in zip(v, rows)]  # noqa: E731
        rv = f["rv"].to_numpy(np.float64)
        lk = f["lk"].to_numpy()
        stocks.append({
            "t": ticker, "sector": sector_of.get(s) or "UNKNOWN", "size": size_of.get(s) or "",
            "w": {"h": [int(x) for x in wh], "l": [int(x) for x in wl], "c": [int(x) for x in wc]},
            "o": ints(o), "h": ints(h), "l": ints(l), "c": ints(c),
            "rv": [None if r < 0 or not np.isfinite(rv[r]) else int(round(rv[r] * 100)) for r in rows],
            "lk": [k for k, r in enumerate(rows) if r >= 0 and lk[r]],
        })
        last = int(rows[rows >= 0].max())
        aft = f.iloc[last + 1:last + 1 + AFTER]
        rev_stocks.append({"t": ticker, "symbol": s, "name": names.get(s) or names.get(str(f["raw_symbol"].iat[rows[first]])) or s,
                           "symbol_then": str(f["raw_symbol"].iat[rows[first]]), "base": float(base), "scale": scale,
                           "after_c": [_num(x) for x in _tick(aft["close"].to_numpy(np.float64) * scale)],
                           "after_dates": [str(x.date()) for x in aft["date"]]})
    # index strip + gates, rebased to 1,000 at the first bar
    gg = gates.set_index("date").reindex(dates)
    assert gg["close"].notna().all(), f"{gid}: gate index missing on a game day"
    ib = float(gg["close"].iat[0])
    mk = market.set_index("date").reindex(dates)
    nb = float(mk["nifty"].iat[0])
    wk = pd.factorize((dates - pd.to_timedelta(dates.weekday, unit="D")).to_numpy())[0]

    lists, nlist = [], []
    by_day = {d: g for d, g in lst.groupby("date")}
    full_n = days[(days["date"] >= play[0]) & (days["date"] <= play[-1])].groupby("date")["n_list"].first()
    for d in play:
        g = by_day.get(d)
        nlist.append(int(full_n.get(d, 0)))
        lists.append([] if g is None else [
            {"t": tmap[r.symbol], "r": int(r.rank), "tier": TIER.get(r.rs_tier, "U"),
             "rs": _num(r.rs_composite), "rs20": _num(r.rs_20d), "rs60": _num(r.rs_60d), "sp": _num(r.stop_pct)}
            for r in g.sort_values("rank").itertuples()])

    playable = {
        "id": gid, "lead": LEAD, "play": PLAY, "warm": WARM, "capital": CAPITAL, "tick": TICK, "wk": [int(x) for x in wk],
        "index": {"c": [_num(x / ib * 1000) for x in gg["close"]], "ma21": [_num(x / ib * 1000) for x in gg["ma21"]],
                  "hold": [int(x) for x in gg["hold_gate"]], "si": [int(x) for x in gg["new_buys_si"]],
                  "buys": [int(x) for x in gg["new_buys"]]},
        "nifty": [_num(x / nb * 1000) for x in mk["nifty"]],
        "stocks": stocks, "lists": lists, "n_list": nlist,
    }

    # v3's own book on the same window (reveal only)
    pidx = {d: k for k, d in enumerate(dates)}
    ge = ghost_eq[ghost_eq["game"] == gid].set_index("date")["total_equity"].astype(float)
    nav = ge.reindex(play).ffill().fillna(float(CAPITAL))
    trades = []
    for r in gt.itertuples():
        sc = scale_of[r.symbol]
        out_px = r.end_mark if r.open_at_end else r.exit_price
        trades.append({"t": tmap[r.symbol], "in": pidx.get(r.entry_date), "out": None if r.open_at_end else pidx.get(r.exit_date),
                       "entry": _num(r.entry_price * sc), "exit": _num(out_px * sc), "shares_real": int(r.shares),
                       "value_in": _num(r.entry_price * r.shares), "pnl": None if r.open_at_end else _num(r.pnl_inr),
                       "r": None if r.open_at_end else _num(r.r_multiple), "why": "Open at end" if r.open_at_end else str(r.exit_reason)})
    reveal = {"id": gid, "dates": {"first": str(dates[0].date()), "start": str(play[0].date()), "end": str(play[-1].date())},
              "stocks": rev_stocks, "v3": {"nav": [_num(x) for x in nav], "trades": trades}}
    return playable, reveal


# ─── whole build ─────────────────────────────────────────────────────────────

def build(feat, market, gi, names, key: bytes, salt: bytes, seed=SEED, fingerprint="") -> dict[str, bytes]:
    """{relative path: bytes}. Same inputs + seed + key + salt -> same bytes."""
    st = Stocks(feat)
    cal = market["date"].to_numpy()
    days = gi["days"].copy()
    games = gi["games"].sort_values("game").reset_index(drop=True)
    files = {}
    for g in games.itertuples():
        rng = np.random.default_rng([seed, int(g.game[1:])])      # per game: any game rebuilds alone
        pl, rv = game(g.game, g.start, g.end, cal, market, gi["gates"], days, gi["ghost_trades"],
                      gi["ghost_equity"], st, names, rng)
        files[f"games/{g.game}.bin"] = seal(key, f"games/{g.game}", _dump(pl))
        files[f"reveal/{g.game}.bin"] = seal(key, f"reveal/{g.game}", _dump(rv))
    files["games/check.bin"] = seal(key, "games/check", CHECK_TEXT)
    if gi.get("rules") is not None:
        files["games/rules.bin"] = seal(key, "games/rules", _dump(gi["rules"]))
    files["games/index.json"] = _dump({
        "format": 1, "games": list(games["game"]), "rules": "games/rules.bin" if gi.get("rules") else None,
        "check": "games/check.bin", "cipher": "AES-256-GCM, gzip inside, nonce = bytes 4-16, AAD = path without .bin",
        "kdf": {"alg": "PBKDF2-SHA256", "rounds": KDF_ROUNDS, "salt": base64.b64encode(salt).decode()},
        "data": fingerprint})
    return files


def write(files: dict[str, bytes], out_dir: str) -> None:
    for sub in ("games", "reveal"):
        d = os.path.join(out_dir, sub)
        os.makedirs(d, exist_ok=True)
        for fn in os.listdir(d):
            if fn.endswith((".bin", ".json")):
                os.remove(os.path.join(d, fn))
    for rel, data in files.items():
        with open(os.path.join(out_dir, rel), "wb") as f:
            f.write(data)


def fingerprint(data_dir: str) -> str:
    man = os.path.join(data_dir, "MANIFEST.json")
    if not os.path.exists(man):
        return ""
    m = json.load(open(man, encoding="utf-8"))["files"]
    return hashlib.sha256(json.dumps({k: v.get("sha256") for k, v in sorted(m.items())}).encode()).hexdigest()[:16]


def passphrase() -> str:
    p = os.environ.get("TRADE_SIM_PASS")
    if p:
        return p
    p = getpass.getpass("Passphrase (not shown): ")
    if p != getpass.getpass("Again: "):
        sys.exit("the two passphrases differ")
    if len(p) < 10:
        sys.exit("use at least 10 characters")
    return p


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="data folder (read only)")
    ap.add_argument("--out", default=os.path.join(REPO, "data"))
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--from-cache", action="store_true", help="reuse .cache/ features")
    a = ap.parse_args()
    pw = passphrase()
    t0 = time.time()
    salt = salt_for(a.data)
    key = derive_key(pw, salt)
    feat, market = features(a.data, a.from_cache)
    print(f"features: {len(feat):,} rows  ({time.time() - t0:.0f}s)", flush=True)
    files = build(feat, market, load_game_inputs(a.data), load_names(a.data), key, salt, a.seed, fingerprint(a.data))
    write(files, a.out)
    size = sum(len(v) for k, v in files.items() if k.startswith("games/"))
    rsize = sum(len(v) for k, v in files.items() if k.startswith("reveal/"))
    print(f"wrote {len(files):,} files; games {size / 1e6:.1f} MB, reveal {rsize / 1e6:.1f} MB  ({time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
