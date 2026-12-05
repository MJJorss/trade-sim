# Trade Sim

A mock trading game that replays anonymised historical NSE market windows, one day at a time, to practise discipline and risk control.

- Play: https://mjjorss.github.io/trade-sim/ (add it to the home screen to install it; it works offline once opened)
- Specification: [SPEC.md](SPEC.md) (section 00 is the current Market-mode design)
- Builder: `build/build_games.py`, tests: `build/tests/test_games.py`
- App: plain JavaScript modules (`js/`), the Lightweight Charts library in `vendor/`, offline support in `sw.js`
- App tests: `node --test "tests/js/*.test.mjs"` (Node 24, no packages; the data tests need a throwaway build in `.cache/testdata`)
- Game files are encrypted; the app asks for the passphrase once per device
- Early design mockup (synthetic data): [design/terminal_mockup.html](design/terminal_mockup.html)

Static site, served by GitHub Pages. No server, no build step in the browser, no requests to any other site.
