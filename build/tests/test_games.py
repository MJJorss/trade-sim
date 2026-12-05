"""
Tests for the Market-mode build. Run after a build:

    $env:TRADE_SIM_DATA = "<data folder>"; $env:TRADE_SIM_PASS = "<passphrase used for the build>"
    ($env:TRADE_SIM_OUT = "<build folder>" to test a build outside data/)
    python build/tests/test_games.py

1. v3 list: the private run reproduced v3 exactly and its list checks passed
2. Look-ahead: a game rebuilt from data cut at a play day equals the full build up to that day;
   the gate strip is a trailing 21-day average
3. Anonymisation: decrypted games hold no symbol, company name, date or real price
4. Encryption: every file is sealed, a wrong passphrase fails, the public index holds no game data
5. Reproducibility: same inputs, seed, passphrase and salt give identical bytes
6. Alignment: v3's own trades and the list prices sit on the game's bars
7. Indicators: MAs, 52-week high/low and ATR derived from the shipped ticks match the full-history values
8. Midcap candles and sector strength: candles close on the gate close and are whole bars; the
   sector table matches a direct recount from the price copy
"""

from __future__ import annotations

import gc
import json
import os
import re
import sys
import unittest

import numpy as np
import pandas as pd
from cryptography.exceptions import InvalidTag

BUILD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BUILD)
import build_games as bg  # noqa: E402
import context  # noqa: E402

DATA = os.environ.get("TRADE_SIM_DATA")
PASS = os.environ.get("TRADE_SIM_PASS")
OUT = os.environ.get("TRADE_SIM_OUT") or os.path.join(bg.REPO, "data")     # another build folder, e.g. a test build


@unittest.skipUnless(DATA and PASS, "set TRADE_SIM_DATA and TRADE_SIM_PASS")
class Games(unittest.TestCase):
    _feat = None

    @classmethod
    def setUpClass(cls):
        cls.idx = json.load(open(os.path.join(OUT, "games", "index.json"), encoding="utf-8"))
        cls.salt = bg.salt_for(DATA)
        cls.key = bg.derive_key(PASS, cls.salt)
        cls.games, cls.revs = {}, {}
        for g in cls.idx["games"]:
            for sub, store in (("games", cls.games), ("reveal", cls.revs)):
                with open(os.path.join(OUT, sub, f"{g}.bin"), "rb") as f:
                    store[g] = json.loads(bg.unseal(cls.key, f"{sub}/{g}", f.read()))
        cls.gi = bg.load_game_inputs(DATA)

    @classmethod
    def feat(cls):
        if cls._feat is None:
            cls._feat = bg.features(DATA, from_cache=True)
        return cls._feat

    # 1 ────────────────────────────────────────────────────────────────────
    def test_1_v3_list(self):
        with open(os.path.join(DATA, "v3_check.json"), encoding="utf-8") as f:
            chk = json.load(f)
        r, lc = chk["reproduction"], chk["list_check"]
        self.assertTrue(r["identical_trades"])
        self.assertLess(r["max_equity_diff_inr"], 0.01)
        self.assertEqual(lc["engine_rows_missing_from_ours"], 0)
        self.assertTrue(lc["rs_identical"])
        self.assertEqual(lc["tier_mismatches_on_those_days"], 0)
        self.assertEqual(lc["rank_order_mismatches_on_those_days"], 0)
        # The list is v3's list for an empty book, so a few of v3's own buys can be missing from it; the
        # private run records why for each one, and every one must be explained.
        self.assertEqual(lc["entered_not_listed"], lc["entered_not_listed_explained"])
        print(f"\n  v3: {r['trades_copy']} trades identical to v3's reference run; list checked on "
              f"{lc['days_same_candidate_set']} of {lc['days_engine_ranked']} days with the same set; "
              f"{lc['entered_not_listed']} v3 buys off the empty-book list, all explained")

    # 2 ────────────────────────────────────────────────────────────────────
    def test_2_lookahead(self):
        g = self.gi["gates"].sort_values("date")
        for lab, gg in g.groupby("index_used"):
            m = gg["close"].rolling(21).mean()
            ok = m.notna()
            self.assertTrue(np.allclose(m[ok], gg["ma21"][ok], rtol=0, atol=1e-6), f"ma21 not trailing ({lab})")
            self.assertTrue(((gg["close"] > gg["ma21"]) == gg["hold_gate"])[ok].all(), f"hold gate != close > ma21 ({lab})")
        games = self.gi["games"].sort_values("start").reset_index(drop=True)
        picks = [games.iloc[int(q * (len(games) - 1))] for q in (0.1, 0.5, 0.9)]
        feat, market = self.feat()
        cal = market["date"].to_numpy()
        names = bg.load_names(DATA)
        checked = 0
        for p in picks:
            k = bg.LEAD + 60                                      # play day 61
            i0 = int(np.searchsorted(cal, np.datetime64(p.start)))
            t = pd.Timestamp(cal[i0 - bg.LEAD + k])
            cut_feat, cut_mkt = context.compute(context.load_inputs(DATA, cutoff=t))
            st = bg.Stocks(cut_feat)
            rng = np.random.default_rng([bg.SEED, int(p.game[1:])])
            sect = bg.sector_table(cut_feat, self.gi["gates"], self.gi["groups"])
            pl, _ = bg.game(p.game, p.start, p.end, cal, cut_mkt, self.gi["gates"], self.gi["days"],
                            self.gi["ghost_trades"], self.gi["ghost_equity"], st, names, rng, strict=False,
                            shape=self.gi["shape"], sect=sect, groups=self.gi["groups"])
            full = self.games[p.game]
            self.assertEqual([s["t"] for s in pl["stocks"]], [s["t"] for s in full["stocks"]])
            for a, b in zip(pl["stocks"], full["stocks"]):
                if all(x is None for x in a["c"]):          # lists only after the cut: nothing to compare
                    self.assertTrue(all(x is None for x in b["c"][:k + 1]))
                    continue
                self.assertEqual(a["w"], b["w"], f"{p.game} {a['t']} warm-up changes when data is cut")
                for f in ("o", "h", "l", "c", "rv"):
                    self.assertEqual(a[f][:k + 1], b[f][:k + 1], f"{p.game} {a['t']} {f} changes when data is cut")
                self.assertEqual([x for x in a["lk"] if x <= k], [x for x in b["lk"] if x <= k])
            self.assertEqual(pl["nifty"][:k + 1], full["nifty"][:k + 1])
            self.assertEqual(pl["lists"][:61], full["lists"][:61])
            for f in ("o", "h", "l", "c", "ma21", "hold"):
                self.assertEqual(pl["index"][f][:k + 1], full["index"][f][:k + 1], f"{p.game} index {f}")
            a, b = pl["sec"], full["sec"]
            upto = k - b["from"] + 1
            for f in ("r20", "r60", "n"):
                cut = [dict(zip(a["g"], row)) for row in a[f][:upto]]
                whole = [{g: v for g, v in zip(b["g"], row) if v is not None} for row in b[f][:upto]]
                self.assertEqual([{g: v for g, v in r.items() if v is not None} for r in cut], whole,
                                 f"{p.game} sector {f} changes when data is cut")
            checked += 1
            del cut_feat, cut_mkt, st
            gc.collect()
        # every list stock trades on the day it is listed
        for gid, gm in self.games.items():
            byt = {s["t"]: s for s in gm["stocks"]}
            for d, lst in enumerate(gm["lists"]):
                for x in lst:
                    self.assertIsNotNone(byt[x["t"]]["c"][bg.LEAD + d], f"{gid} day {d} {x['t']} has no bar")
        print(f"\n  look-ahead: {checked} games rebuilt from cut data identical up to the cut; gates trailing")

    # 3 ────────────────────────────────────────────────────────────────────
    def test_3_anonymisation(self):
        date_re = re.compile(r"(19|20)\d\d-\d\d-\d\d|\d\d-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)")
        keys = {"id", "lead", "play", "warm", "capital", "tick", "wk", "index", "nifty", "stocks", "lists", "n_list", "sec"}
        skeys = {"t", "sector", "grp", "size", "w", "o", "h", "l", "c", "rv", "lk"}
        worst = 1.0
        for gid, gm in self.games.items():
            txt = json.dumps(gm, ensure_ascii=False)
            self.assertIsNone(date_re.search(txt), f"date-like text in {gid}")
            self.assertEqual(set(gm), keys)
            rv = self.revs[gid]
            for s in rv["stocks"]:
                for word in {s["symbol"], s["symbol_then"], s["name"]}:
                    self.assertNotIn(f'"{word}"', txt, f"{gid} shows {word}")
                worst = min(worst, abs(s["scale"] - 1))
            for s in gm["stocks"]:
                self.assertEqual(set(s), skeys)
                self.assertRegex(s["t"], r"^STK·\d{4}$")
            self.assertEqual(len({s["t"] for s in gm["stocks"]}), len(gm["stocks"]))
        self.assertGreaterEqual(worst, 0.0476, "a game shows prices within 5% of real")
        print(f"\n  anonymisation: {len(self.games)} games clean; min |scale-1| {worst:.3f}")

    # 4 ────────────────────────────────────────────────────────────────────
    def test_4_encryption(self):
        self.assertEqual(set(self.idx), {"format", "games", "rules", "check", "cipher", "kdf", "data"})
        with open(os.path.join(OUT, "games", "check.bin"), "rb") as f:
            blob = f.read()
        self.assertEqual(bg.unseal(self.key, "games/check", blob), bg.CHECK_TEXT)
        wrong = bg.derive_key(PASS + "x", self.salt)
        with self.assertRaises(InvalidTag):
            bg.unseal(wrong, "games/check", blob)
        n = 0
        for sub in ("games", "reveal"):
            for fn in os.listdir(os.path.join(OUT, sub)):
                if fn.endswith(".bin"):
                    with open(os.path.join(OUT, sub, fn), "rb") as f:
                        b = f.read()
                    self.assertEqual(b[:4], bg.MAGIC, fn)
                    self.assertNotIn(b'"stocks"', b, fn)
                    n += 1
                elif fn != "index.json":
                    self.fail(f"unexpected plain file {sub}/{fn}")
        print(f"\n  encryption: {n} sealed files; wrong passphrase refused")

    # 5 ────────────────────────────────────────────────────────────────────
    def test_5_reproducible(self):
        feat, market = self.feat()
        files = bg.build(feat, market, self.gi, bg.load_names(DATA), self.key, self.salt, bg.SEED, self.idx["data"])
        on_disk = {f"{sub}/{fn}" for sub in ("games", "reveal") for fn in os.listdir(os.path.join(OUT, sub))}
        self.assertEqual(set(files), on_disk)
        for rel, data in files.items():
            with open(os.path.join(OUT, rel), "rb") as f:
                self.assertEqual(data, f.read(), rel)
        print(f"\n  reproducible: {len(files)} files byte-identical on rebuild")

    # 6 ────────────────────────────────────────────────────────────────────
    def test_6_alignment(self):
        n_tr = n_ls = 0
        for gid, gm in self.games.items():
            byt = {s["t"]: s for s in gm["stocks"]}
            rv = self.revs[gid]
            scale = {s["t"]: s["scale"] for s in rv["stocks"]}
            px = lambda s, f, i: None if s[f][i] is None else s[f][i] * bg.TICK  # noqa: E731
            for tr in rv["v3"]["trades"]:
                s = byt[tr["t"]]
                if tr["in"] is None:
                    continue
                c = px(s, "c", tr["in"])
                self.assertAlmostEqual(tr["entry"], c, delta=c * 0.003 + bg.TICK, msg=f"{gid} {tr['t']} entry")
                if tr["out"] is not None:
                    lo, hi = px(s, "l", tr["out"]), px(s, "h", tr["out"])
                    self.assertTrue(lo * 0.995 - bg.TICK <= tr["exit"] <= hi * 1.005 + bg.TICK, f"{gid} {tr['t']} exit")
                n_tr += 1
            # list prices: the engine's close on the list day, rescaled, is the game's close
            sym = {s["t"]: s["symbol"] for s in rv["stocks"]}
            for k, lst in enumerate(gm["lists"]):
                for x in lst:
                    lp = self._list_price(gid, k, sym[x["t"]])
                    c = px(byt[x["t"]], "c", bg.LEAD + k)
                    self.assertAlmostEqual(lp * scale[x["t"]], c, delta=c * 0.005 + bg.TICK, msg=f"{gid} day {k} {x['t']}")
                    n_ls += 1
        print(f"\n  alignment: {n_tr} v3 trades and {n_ls} list entries sit on the game's bars")

    def _list_price(self, gid, k, symbol):
        if not hasattr(self, "_lp"):
            d = self.gi["days"]
            self._lp = {(dt, s): p for dt, s, p in zip(d["date"], d["symbol"], d["price"])}
            self._cal = {}
        if gid not in self._cal:
            feat, market = self.feat()
            cal = market["date"].to_numpy()
            g = self.gi["games"].set_index("game").loc[gid]
            i0 = int(np.searchsorted(cal, np.datetime64(g["start"])))
            self._cal[gid] = pd.DatetimeIndex(cal[i0:i0 + bg.PLAY])
        return self._lp[(self._cal[gid][k], symbol)]

    # 7 ────────────────────────────────────────────────────────────────────
    def test_7_indicators(self):
        """The app derives indicators from the shipped ticks (over each stock's own bars, skipping
        days it did not trade). Done here the same way, they must match the full-history values."""
        feat, _ = self.feat()
        st = bg.Stocks(feat)
        cal = self.feat()[1]["date"].to_numpy()
        tol = {"ma20": .003, "ma50": .003, "ma150": .003, "ma200": .003, "hi52": .001, "lo52": .001, "atr": .03}
        worst = {k: 0.0 for k in tol}
        n = 0
        for gid in sorted(self.games)[:8]:
            gm, rv = self.games[gid], self.revs[gid]
            g = self.gi["games"].set_index("game").loc[gid]
            i0 = int(np.searchsorted(cal, np.datetime64(g["start"])))
            shown = pd.DatetimeIndex(cal[i0 - bg.LEAD:i0 + bg.PLAY])
            for s, r in zip(gm["stocks"], rv["stocks"]):
                # the stock's own bars: warm-up, then the shown days it traded
                arr = lambda k: np.array(s["w"][k] + [np.nan if x is None else x for x in s[k]], float) * bg.TICK  # noqa: E731
                c, h, lo = arr("c"), arr("h"), arr("l")
                ok = ~np.isnan(c)
                cs, hs, ls = pd.Series(c[ok]), pd.Series(h[ok]), pd.Series(lo[ok])
                nw = len(s["w"]["c"])
                pc = cs.shift(1)
                tr = pd.concat([hs - ls, (hs - pc).abs(), (ls - pc).abs()], axis=1).max(axis=1)
                tr.iloc[0] = hs.iloc[0] - ls.iloc[0]
                ref = {f"ma{w}": cs.rolling(w, min_periods=w).mean() for w in (20, 50, 150, 200)}
                ref["hi52"], ref["lo52"] = hs.rolling(250, min_periods=250).max(), ls.rolling(250, min_periods=250).min()
                ref["atr"] = tr.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
                full = {k: np.full(len(c), np.nan) for k in ref}
                for k, v in ref.items():
                    full[k][ok] = v.to_numpy()
                f = st.frame(r["symbol"]).set_index("date").reindex(shown)
                for k in tol:
                    want = f[k].to_numpy(np.float64) * r["scale"]
                    got = full[k][nw:]
                    have = ~np.isnan(want)
                    self.assertTrue((~np.isnan(got[have])).all(), f"{gid} {s['t']} {k}: warm-up too short")
                    if have.any():                      # relative error, beyond one tick of rounding
                        e = np.nanmax(np.maximum(np.abs(got[have] - want[have]) - bg.TICK, 0) / want[have])
                        worst[k] = max(worst[k], e)
                        self.assertLess(e, tol[k], f"{gid} {s['t']} {k} off by {e:.4f}")
                n += 1
        print(f"\n  indicators: {n} stocks rebuilt from ticks; worst error " +
              ", ".join(f"{k} {v * 100:.2f}%" for k, v in worst.items()))

    # 8 ────────────────────────────────────────────────────────────────────
    def test_8_candles_and_sectors(self):
        g = self.gi["gates"].set_index("date")
        feat, market = self.feat()
        cal = market["date"].to_numpy()
        flat = 0
        for gid, gm in self.games.items():
            ix = gm["index"]
            st = self.gi["games"].set_index("game").loc[gid]
            i0 = int(np.searchsorted(cal, np.datetime64(st["start"])))
            shown = pd.DatetimeIndex(cal[i0 - bg.LEAD:i0 + bg.PLAY])
            gc_ = g["close"].reindex(shown).to_numpy()
            self.assertTrue(np.allclose(np.array(ix["c"]) / 1000 * gc_[0], gc_, rtol=1e-5), f"{gid} candle close != gate")
            for o, h, l, c in zip(ix["o"], ix["h"], ix["l"], ix["c"]):
                self.assertGreaterEqual(h + 0.011, max(o, c), gid)
                self.assertLessEqual(l - 0.011, min(o, c), gid)
                flat += o == h == l == c
            sec = gm["sec"]
            self.assertEqual(sec["from"], bg.LEAD - bg.SEC_BACK)
            for f in ("r20", "r60", "n"):
                self.assertEqual(len(sec[f]), bg.PLAY + bg.SEC_BACK)
                self.assertTrue(all(len(r) == len(sec["g"]) for r in sec[f]))
            self.assertTrue(all(sum(v is not None for v in r) >= 10 for r in sec["n"]), f"{gid}: few sectors")
            self.assertTrue(all(v is None or v >= context.SECTOR_MIN_MEMBERS for r in sec["n"] for v in r))
            self.assertTrue(all(s["grp"] not in bg.NO_GROUP for s in gm["stocks"]), gid)
        # direct recount for one group on one day
        gm = self.games[sorted(self.games)[50]]
        st = self.gi["games"].set_index("game").loc[sorted(self.games)[50]]
        i0 = int(np.searchsorted(cal, np.datetime64(st["start"])))
        day = pd.Timestamp(cal[i0 + 30])
        sec = gm["sec"]
        row = bg.LEAD + 30 - sec["from"]
        gname = sec["g"][int(np.nanargmax([np.nan if v is None else v for v in sec["n"][row]]))]
        mem = [s for s, x in self.gi["groups"].items() if x == gname]
        r20 = []
        stx = bg.Stocks(feat)
        for s in mem:
            f = stx.frame(s)
            if f is None:
                continue
            f = f[f["date"] <= day]
            if len(f) < 61 or f["date"].iat[-1] != day or not f["v50"].iat[-1] >= context.FLOOR:
                continue
            r20.append(f["close"].iat[-1] / f["close"].iat[-21] - 1)
        mid = g["close"].loc[:day]
        want = (np.median(r20) - (mid.iat[-1] / mid.iat[-21] - 1)) * 100
        k = sec["g"].index(gname)
        self.assertEqual(sec["n"][row][k], len(r20))
        self.assertAlmostEqual(sec["r20"][row][k], round(want, 1), delta=0.051)
        print(f"\n  candles: {len(self.games)} games close on the gate, {flat} flat bars; "
              f"sector recount {gname}: {len(r20)} stocks, {want:.2f}% vs Midcap")


if __name__ == "__main__":
    unittest.main(verbosity=2)
