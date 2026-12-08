# Catan as MPC (ME C231A / EE C220B)

Open `catan.html` in a browser. It is one self-contained file with no network calls, and it also runs inside a sandboxed iframe.

| File | What it is |
|---|---|
| `catan.html` | The GUI: Play, Watch, Inside the MPC, Trades, Placement, Experiments. Built by `node build_html.js`. |
| `catan_core.js` | Engine, policies and MPC solver as plain JavaScript with no DOM access. The same code is inlined in `catan.html`. Built from `src/` by `node build.js`. |
| `run_experiments.js` | The experiment suite. Writes `results.json`. Use `--scale=0.1` for a quick run, `--only=E2a,E3` to pick experiments, and `--skipDone=1` to keep finished rows. |
| `RESULTS.md` | Tables with 95% intervals, plus takeaways. Rebuild the tables with `node make_results_md.js`. |
| `EXPLAINER.md` | Every part of the agent mapped to MPC vocabulary. |
| `tests/` | `engine_test.js` (rules, invariants, random games), `eval_test.js`, `scenarios.js` (13 hand-checkable positions), `bruteforce.js` (solver vs naive expectimax), `trade_setup_test.js`, `decision_studies.js`. |

Run everything:

```
node build.js && node build_html.js
node tests/engine_test.js 10000
node tests/eval_test.js
node tests/scenarios.js
node tests/trade_setup_test.js
node tests/bruteforce.js 200 3 1
node run_experiments.js
node tests/decision_studies.js 12 4
node make_results_md.js && node build_html.js
```

Source layout (`src/`, concatenated in this order): `01_rng_board` (seeded PRNG, geometry, layouts), `02_rules` (state, legality, transitions, invariants), `03_eval` (evaluator, plan generator, discards, robber), `04_baseline` (random and scripted players), `05_solver` (the MPC), `06_mpc_policy` (the controller as a player), `07_trade` (trading protocol), `08_game` (game runner), `09_setup` (placement optimizer).
