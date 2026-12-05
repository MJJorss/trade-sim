"""
Write the fixtures the app's JavaScript tests compare against (tests/js/).

    $env:TRADE_SIM_DATA = "<data folder>"; $env:TRADE_SIM_PASS = "<passphrase of that build>"
    python build/tests/make_js_fixtures.py --built .cache/testdata

Run it on a throwaway-passphrase build in .cache/ (ignored by git), never on the published data.
Writes <built>/fixtures.json:
    pass, files  - the passphrase and the SHA-256 of each sampled file's plaintext (decrypt test)
    indicators   - for sampled stocks, the moving averages, 52-week high/low, ATR(14) and the Phase 2 EMA
                   worked out in pandas from the shipped ticks over each stock's own bars
                   (the same method build test 7 proves against the full price history)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import build_games as bg  # noqa: E402

GAMES = ("g001", "g037", "g100")
STOCKS_PER_GAME = 12


def indicators(s: dict, ema_len: int) -> dict:
    arr = lambda k: np.array(s["w"][k] + [np.nan if x is None else x for x in s[k]], float) * bg.TICK  # noqa: E731
    c, h, lo = arr("c"), arr("h"), arr("l")
    ok = ~np.isnan(c)
    cs, hs, ls = pd.Series(c[ok]), pd.Series(h[ok]), pd.Series(lo[ok])
    pc = cs.shift(1)
    tr = pd.concat([hs - ls, (hs - pc).abs(), (ls - pc).abs()], axis=1).max(axis=1)
    tr.iloc[0] = hs.iloc[0] - ls.iloc[0]
    ref = {f"ma{w}": cs.rolling(w, min_periods=w).mean() for w in (20, 50, 150, 200)}
    ref["hi52"], ref["lo52"] = hs.rolling(250, min_periods=250).max(), ls.rolling(250, min_periods=250).min()
    ref["atr"] = tr.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    ref["ema"] = cs.ewm(span=ema_len, adjust=False).mean()          # length from the rules card
    nw = len(s["w"]["c"])
    out = {}
    for k, v in ref.items():
        full = np.full(len(c), np.nan)
        full[ok] = v.to_numpy()
        out[k] = [None if np.isnan(x) else round(float(x), 6) for x in full[nw:]]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--built", required=True)
    a = ap.parse_args()
    data, pw = os.environ["TRADE_SIM_DATA"], os.environ["TRADE_SIM_PASS"]
    key = bg.derive_key(pw, bg.salt_for(data))
    fx = {"pass": pw, "files": {}, "indicators": {}}
    rng = np.random.default_rng(7)
    with open(os.path.join(a.built, "games", "rules.bin"), "rb") as f:
        ema_len = int(json.loads(bg.unseal(key, "games/rules", f.read()))["params"]["phase2_ema"])
    for g in GAMES:
        for sub in ("games", "reveal"):
            with open(os.path.join(a.built, sub, f"{g}.bin"), "rb") as f:
                plain = bg.unseal(key, f"{sub}/{g}", f.read())
            fx["files"][f"{sub}/{g}"] = hashlib.sha256(plain).hexdigest()
            if sub == "games":
                gm = json.loads(plain)
        pick = rng.choice(len(gm["stocks"]), size=min(STOCKS_PER_GAME, len(gm["stocks"])), replace=False)
        fx["indicators"][g] = {gm["stocks"][i]["t"]: indicators(gm["stocks"][i], ema_len) for i in sorted(pick)}
    for name in ("games/check", "games/rules"):
        with open(os.path.join(a.built, f"{name}.bin"), "rb") as f:
            fx["files"][name] = hashlib.sha256(bg.unseal(key, name, f.read())).hexdigest()
    with open(os.path.join(a.built, "fixtures.json"), "w", encoding="utf-8") as f:
        json.dump(fx, f, separators=(",", ":"))
    n = sum(len(v) for v in fx["indicators"].values())
    print(f"fixtures: {len(fx['files'])} files hashed, {n} stocks' indicators")


if __name__ == "__main__":
    main()
