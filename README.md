# Catan as Model Predictive Control

ME C231A / EE C220B final project, Fall 2026. Ghasemfar, Brooks, Young, Sam, Varun.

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

Blue against three scripted players, 200 games per row, Blue taking every seat in turn. Chance is 25%. The full table is in `results.csv` (still being filled in).

| Cost | Lookahead | Blue wins |
|---|---|---|
| Points only | 1 | 31% |
| Points + position | 0 | 66% |
| Points + position | 1 | 67% |
| + Longest Road | 1 | 71% |

So far: the cost function matters far more than how far ahead we look.
