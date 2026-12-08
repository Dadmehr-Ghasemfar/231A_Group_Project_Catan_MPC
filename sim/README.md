# catan_sim: headless C++ benchmark for the Catan MPC

`catan_sim.cpp` ports the JavaScript engine and controllers to C++. The port covers rules, the scripted baseline, the MPC solver with scenario dice and max^n opponents, and the max^n opening search. On the same seed it plays the same game as the JavaScript, including the same board, dice and every decision. `cross_check.sh` verifies this on 21 games covering 7 policy mixes.

## Build

    g++ -O3 -march=native -std=c++17 -pthread catan_sim.cpp -o catan_sim

## Run

    ./catan_sim game <seed> <spec> <spec> <spec> <spec>        # one game: winner turns vp1..vp4
    ./catan_sim bench <agentSpec> <oppSpec> <seeds> <seedBase> <threads>

`bench` plays every seed 4 times, rotating the agent through seats 1–4 against three copies of the opponent. It prints one line per game:

    seed seat winner turns agentVP agentMoves agentMs agentNodes

## Policy specs

Each spec is a base policy plus optional suffixes.

Base policies:

| Base | Meaning |
|---|---|
| `base` | the scripted baseline |
| `greedy` | MPC with N=0 |
| `mpcN` | MPC planning N rounds ahead |

Suffixes:

| Suffix | Effect |
|---|---|
| `:K8` | 8 dice scenarios |
| `:B2` | branch only on the first 2 own decisions, then follow the best one-turn plan |
| `:place` | max^n opening search (otherwise the opening takes the spot with the most pips) |
| `:A8` | opening production weight α=8 |
| `:Fm` | flat card values, which drops the resource-scarcity weights |
| `:par` | paranoid (min-max) opponent model |
| `:nom` | nominal (expected) dice |

Team-design options (added 3 Dec):

| Suffix | Effect |
|---|---|
| `:team` | the team design: expected dice with decimal cards and the expected 7 discard, points-only cost, rule-of-thumb robber and discards |
| `:vp` | points-only cost |
| `:abs` | "just win": own value, not the gap to the best rival |
| `:xd` | expected 7 discard (with `:nom`) |
| `:tr` | rule-of-thumb robber and discards |
| `:P8`, `:M16` | wider search: 8 spots per build type, 16 plans |

`bench` also takes `np=2` (2 players) and `rand` (random opening settlements for everyone).
`run_team.sh` and `team_report.py` reproduce `team_report/catan_team_design.pdf`.

The benchmark agent is `mpcN:K8:place:A8:Fm`. For N≥3 it adds `:B2`.

## Reproduce

    ./run_sweep.sh        # all experiments, writes results/*.txt
    python3 analyze.py    # report/summary.json and report/fig/*.svg
    python3 build_report.py   # report/catan_mpc_benchmark.pdf
