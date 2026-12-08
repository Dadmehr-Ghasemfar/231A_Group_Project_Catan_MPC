# Catan as Model Predictive Control

ME C231A / EE C220B final project, Fall 2026, UC Berkeley.

A receding-horizon controller plays *Settlers of Catan*: at every turn it solves a finite-horizon optimal control problem over the next N rounds (dice are a random disturbance, opponents a strategic one), applies only the first turn plan, and solves again next turn.

Live demo: https://www.danielghasemfar.com/applets/catan_mpc.html

**Problem formulation:** [ABOUT.md](ABOUT.md) defines the state, input, disturbance, dynamics, constraints, cost and the CFTOC in ME C231A notation (printable: [docs/about.pdf](docs/about.pdf), LaTeX source [docs/about.tex](docs/about.tex)).

## Folders

| Folder | What it holds |
|---|---|
| `web/` | The interactive demo (p5.js). `index.html` + `catan_mpc.js` + `style.css` run on their own: open `index.html` or serve the folder (`python -m http.server`). `catan_mpc.js` contains the full game engine and controller, so the browser runs everything; no server. |
| `engine/` | The JavaScript engine in readable modules (`src/01_rng_board.js` … `src/09_setup.js`), the 6-tab research GUI (`catan.html`), experiment runner, tests (exact brute-force check of the solver, scenario tests, 10,000-game engine test) and the first results (`RESULTS.md`, `EXPLAINER.md`). `node build.js` rebuilds `catan_core.js` from `src/`. |
| `sim/` | `catan_sim.cpp`: headless C++ port of the engine and controller for benchmarking. Plays bit-identical games to the JavaScript (`cross_check.sh`). Sweep scripts, raw per-game results and the report generators. See `sim/README.md`. |
| `reports/` | `benchmark/catan_mpc_benchmark.pdf` (lookahead N = 0…8, opening study, 16,300 games) and `team_design/catan_team_design.pdf` (the team's 3 Dec formulation in vector form, benchmarked against the current controller). |
| `docs/` | Project proposal, build plan, meeting notes and `CONCLUSIONS.md`. |

## Quick start

    # play in the browser
    cd web && python -m http.server 8000      # then open http://localhost:8000

    # benchmark offline (C++17)
    cd sim && g++ -O3 -std=c++17 -pthread catan_sim.cpp -o catan_sim
    ./catan_sim bench mpc1:K8 base 50 1000 2      # N=1 controller vs 3 scripted players, 200 games

    # check the C++ and JavaScript play the same games
    cd sim && ./cross_check.sh

## Rules used

4 players (2 supported in the simulator), 10 VP to win, standard 19-hex board shuffled per seed (no adjacent 6/8), 9 ports, robber with discards on a 7, Longest Road. No development cards (so no Largest Army). Bank and port trades; player-to-player trades optional in the demo (both sides must gain by their own evaluation), off in benchmarks.
