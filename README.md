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

## Running it

The pages need no install. Open them in a browser, or serve the folder:

    python -m http.server 8000

The benchmark needs Node:

    node benchmark.js            # everything (slow)
    node benchmark.js cost       # one experiment: lookahead, cost, opponents or duel

## The rules we use

Standard board, 10 points to win, robber, Longest Road, bank and port trades, one-for-one trades between players. No development cards.

## Opponents

- **Scripted**: fixed beginner rules, no lookahead. Build a city if you can, else a settlement, else a road toward the best open spot.
- **Greedy**: our controller with lookahead 0 (best plan for this turn only).
- **MPC**: our controller looking 1 round ahead.

## Results

Blue (lookahead 1, points + position cost) against three scripted players unless noted. Chance is 25% with 4 players, 50% one-on-one. Blue takes every seat in turn. Numbers are still coming in; `results.csv` has the latest counts and 95% intervals, and `docs/results.pdf` plots them.

| Setup | Games | Blue wins |
|---|---|---|
| Points-only cost | 100 | 36% |
| Points + position cost | 100 | 72% |
| Just win (ignore rivals) | 100 | 63% |
| Trading off | 100 | 53% |
| Lookahead 0 / 2 / 3 / 4 | 100 each | 65% / 60% / 65% / 63% |
| vs 3 MPC opponents | 100 | 25% |
| One-on-one vs scripted | 100 | 63% |

So far: the cost function matters far more than how far ahead we look, and against opponents that use the same cost, Blue is no better than chance.
