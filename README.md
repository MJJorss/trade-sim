# Trade Sim

A mock trading game that replays anonymised historical NSE market windows, one day at a time, to practise discipline and risk control.

- Specification: [SPEC.md](SPEC.md) (section 00 is the current Market-mode design)
- Builder: `build/build_games.py`, tests: `build/tests/test_games.py`
- Game files are encrypted; the app asks for the passphrase once per device
- Early design mockup (synthetic data): [design/terminal_mockup.html](design/terminal_mockup.html)

Static site, served by GitHub Pages. No server, no build step in the browser.
