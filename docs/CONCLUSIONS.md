# Conclusions so far (8 Dec 2026)

Details and figures: `reports/benchmark/catan_mpc_benchmark.pdf` and `reports/team_design/catan_team_design.pdf`. Raw results: `sim/results/`, `sim/results_team/`.

## Lookahead (16,300 simulated games)

- One round of lookahead helps: N=1 wins about 4 points more than N=0 (pooled over three opponent types, 600 paired games per N, 95% CI +0.3 to +8.3).
- No horizon from N=2 to N=8 adds anything measurable. Every N lands between 28% and 33% pooled.
- Cost per move: 0.07 ms (N=0), 10 ms (N=1), 55 ms (N=2), about 0.3 s (N=8, branching on the first two own decisions only). The full tree at N=3 costs about 3x the capped tree, with no significant gain.
- Likely reason it stops improving: each move averages over only 8 sampled dice sequences, which may be too few to see past about two rounds. Not yet tested.
- Single demo games cannot separate lookaheads: one game is mostly dice. Differences of a few points need hundreds of games.

## Opening placement

- The max^n draft search as first written lost to simply taking the spot with the most pips (13% vs 25% chance level in tuning). Cause: weighting each resource by its board scarcity, which pulled picks to low-pip ore and brick.
- Fix: value cards equally (ports still count) and weight opening production by alpha = 8. The planned opening then wins 39% against scripted players, versus 32% for the most-pips opening with the same in-game controller.

## The team's design (3 Dec formulation) vs the current controller

| | 4 players (chance 25%) | 2 players (chance 50%) |
|---|---|---|
| Team design: expected dice, points-only cost | 8% | 29% |
| + value-function cost | 26% | 34% |
| + value-based robber and discards | 24% | 32% |
| + sampled dice (= current design) | 27% | 36% |

- The cost function decides almost everything. With points only, almost every plan ends the horizon on the same score, so the controller cannot tell a good settlement spot from a bad one or see why to build a road.
- A longer horizon partly substitutes for a weak terminal cost (team design 8% at N=1 to 12% at N=8), but slowly.
- "Win and make others lose" (gap to the best rival) beats "just win" (own value only): 27% vs 24% with 4 players, 36% vs 17% with 2.
- In 2-player games no controller beats the scripted player with random openings. The value function was tuned for 4 players.

## Open issues raised by the team (7 Dec)

- The controller never goes for Longest Road: the value function gives it no credit until it is held, and a 1-4 round horizon rarely sees 5+ roads.
- In the demo Blue always moves first (the benchmarks rotate seats).
- Only the latest decision is visible in the demo; a full decision log is wanted.
