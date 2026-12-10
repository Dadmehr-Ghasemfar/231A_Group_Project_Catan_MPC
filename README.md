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

Run 2 settings: Blue (lookahead 1, points + position cost, expected-value dice roll, greedy model of the opponents) against three scripted players unless noted. Chance is 25% with 4 players, 50% one-on-one. Blue takes every seat in turn. The run is in rounds (40, 100, 200, 400 games per setup) and a setup stops once its 95% interval is within ±5 points. `results.csv` has the latest counts and intervals, and `docs/results.pdf` plots them.

The first run (before trades were part of the plan, and with averaged dice rolls) is kept in `archive/run1_2026-12-08/`.

Final numbers, 400 games per setup (200 for the max point gap, which was already within ±5):

| Setup | Blue wins (95% interval) | ms per move |
|---|---|---|
| Lookahead 0 / 1 / 2 | 59.5% / 58% / 57% | 1.5 / 21 / 168 |
| Lookahead 3 / 4 / 5 | 52.5% / 52% / 50% | 323 / 420 / 598 |
| Max point gap cost | 11% (7–16) | 6 |
| + Longest Road cost | 62% (57–67) | 20 |
| Just win (ignore rivals) | 55% (50–60) | 20 |
| Averaged dice rolls (8) | 57% (52–62) | 276 |
| Player trading off | 46.5% (42–51) | 6 |
| Blue's model of the opponents: scripted / greedy / MPC, vs 3 scripted | 56% / 58% / 55% | 9 / 21 / 460 |
| Same three models, vs 3 greedy | 28% / 26% / 29.5% | |
| Same three models, vs 3 MPC | 21.5% / 25% / 23% | |
| One-on-one vs scripted, lookahead 1 / 2 | 49.5% / 46% | 4 / 15 |
| One-on-one vs greedy | 47% (42–52) | 3.5 |

What this says:

- The cost matters most. The max point gap alone is far below chance; points + position and + Longest Road are the best.
- Trades in the plan add about 12 points with 4 players.
- Looking further ahead doesn't help and slowly hurts, at a large cost in time.
- The expected-value dice roll is as good as averaging 8 rolls and about 13 times faster.
- How Blue predicts the opponents makes no clear difference.
- Against opponents that use the same controller, and one-on-one, Blue is at chance.

After run 2, we replayed one-on-one games on the same 400 boards to find out why one-on-one got worse than in run 1 (65.75% there):

| One-on-one vs scripted, same 400 boards | Blue wins |
|---|---|
| Run-1 engine, averaged dice rolls | 65.75% |
| Current engine, averaged dice rolls | 59% |
| Current engine, averaged dice rolls, player trading off | 62.5% |
| Current engine, expected-value dice roll (run 2) | 49.5% |

Most of the drop is the dice: one-on-one, averaging 8 dice sequences beats the expected-value roll by about 10 points (with 4 players it makes no difference). So averaged dice rolls are the default again. The rest of the gap is a few points, within noise.
