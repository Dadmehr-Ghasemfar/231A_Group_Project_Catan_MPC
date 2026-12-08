# Catan as Model Predictive Control

ME C231A / EE C220B final project, Fall 2026.

A controller that plays Settlers of Catan. Each turn it looks a few rounds ahead, picks the plan with the lowest expected cost, plays it, and plans again next turn.

- **Watch it play** three opponents: https://www.danielghasemfar.com/applets/catan_mpc.html (or open `watch.html`)
- **Play against it** one-on-one: https://www.danielghasemfar.com/applets/catan_play.html (or open `play.html`)
- **How it works**, with the math: [ABOUT.md](ABOUT.md)

## Files

| File | What it is |
|---|---|
| `catan.js` | The game rules and the controller. Everything else uses this. |
| `watch.html`, `watch.js` | Watch Blue (the MPC) play three opponents. |
| `play.html`, `play.js` | You against the MPC. Save the game as a CSV when you finish. |
| `board.js`, `style.css` | Drawing and styling shared by both pages. |
| `benchmark.js` | Plays hundreds of games and writes `results.csv`. |
| `results.csv` | The numbers below. |
| `plots.py`, `docs/results.pdf` | Plots of `results.csv`. |
| `docs/state_demo.pdf` | One page: what is in the state, input and disturbance, and one step of the dynamics, with numbers. |
| `archive/` | Earlier benchmark runs, kept with the code that made them. |

## Running it

The pages need no install. Open them in a browser, or serve the folder:

    python -m http.server 8000

The benchmark needs Node:

    node benchmark.js            # everything (slow; safe to stop and restart)
    node benchmark.js 0 2        # every 2nd setup from 0; run "1 2" alongside to use two cores
    python plots.py              # results.csv -> docs/results.pdf

## The rules we use

Standard board, 10 points to win, robber, Longest Road, bank and port trades, one-for-one trades between players. No development cards.

## Opponents

- **Scripted**: fixed beginner rules, no lookahead. Build a city if you can, else a settlement, else a road toward the best open spot.
- **Greedy**: our controller with lookahead 0 (best plan for this turn only).
- **MPC**: our controller looking 1 round ahead.

Separately, Blue has to *predict* the opponents inside its lookahead. That model is a setting too (scripted, greedy or MPC), and the benchmark tries every model against every kind of real opponent.

## Results

Blue (lookahead 1, points + position cost, expected-value dice roll, greedy model of the opponents) against three scripted players unless noted. Chance is 25% with 4 players, 50% one-on-one. Blue takes every seat in turn. The run is in rounds (40, 100, 200, 400 games per setup) and a setup stops once its 95% interval is within ±5 points. `results.csv` has the latest counts and intervals, and `docs/results.pdf` plots them.

The first run (before trades were part of the plan, and with averaged dice rolls) is kept in `archive/run1_2026-12-08/`.
