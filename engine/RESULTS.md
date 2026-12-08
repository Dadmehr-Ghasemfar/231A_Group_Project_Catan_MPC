# Results

All numbers come from `results.json` (written by `node run_experiments.js` and `node tests/decision_studies.js`) and from the verification logs in `logs/`. Reported games: game seeds 100000 and up (tuning used seeds 1000-3999). Within an experiment, every configuration plays the same seeds (same boards and dice), and each seed is played four times with the tested policy rotated through seats 1 to 4. Chance level is 25%. Intervals are 95% Wilson intervals for win rates and normal intervals for means. Default agent: MPC with scenario dice (K=16), max^n opponents, top M=8 plans, terminal cost V_f + extensions (Section 3.1 of EXPLAINER.md), no player trading unless stated. Baseline = scripted heuristic (city > settlement > road toward a spot; 4:1 trades only to fund those; pip-count placement).

Compute: 2 CPU cores. Where the build plan asked for 400 games per configuration but the compute did not allow it, the table shows the number actually played, and the interval width shows the cost.

## Takeaways

1. **Lookahead buys about one to two rounds, then it plateaus.** Against three scripted baselines, win rate goes 31.5% (N=0) → 35.0% (N=1) → 32.5% (N=2) → 37.5% (N=3, only 32 games). Every point is above the 25% chance line, but the intervals beyond N=0 overlap. Against three MPC players at N=1, the effect is clearer: 17.7% (N=0) → 21.9% (N=1) → 37.5% (N=2) → 37.5% (N=3). Here the plateau starts at N=2. Compute per move grows about 4-5x per extra round (E2a: about 1 ms, 0.2 s, 1.1 s and 4 s, measured with both cores busy), so N=1 to 2 is the practical sweet spot. Beyond that the dice wash out what the extra lookahead could add.
2. **The terminal cost matters more than the horizon (the HW6 lesson).** At N=0, VP-only wins 4.5%, V_f as specified 19.5% (below chance), and V_f plus the two cost-to-go terms 31.5%. At N=1 the same ordering holds: 12.5% / 20.0% / 32.5%. Lookahead partly rescues a poor terminal cost (VP-only rises from 4.5% to 12.5%), but no horizon we could afford closes the gap. The specified V_f has two structural problems: cards in hand are worth nothing, and building a settlement *lowers* the open-spots term. EXPLAINER.md §3.1 explains both and the two terms added for them.
3. **Scenario MPC with K=16 is as good as the exact expectation at a tiny fraction of the cost; certainty-equivalent MPC is not.** On 12 sampled 4-player positions at N=1, K=16 picked the same plan as exact chance nodes 11 times out of 12, losing about 0.001 W. It took about 150 ms instead of about 98 s. Nominal (expected income, no 7s) agreed only half the time, and in games it won 25.8%, versus 35.0% for K=16 on the same seeds. Ignoring variance and the robber costs real strength.
4. **Proposing trades is a large advantage; robust MPC costs nothing.** With trading on, four MPC players make about 27 trades a game, accept 24% of the offers they are asked, and refuse the current leader about 11 times a game. Games are shorter: 64 turns vs 85. When only one seat may propose (the others can only accept or refuse), that seat wins 53.1% [36.4%, 69.1%] over 32 games, about twice chance: the proposer picks the trade, so it captures most of the joint gain. The paranoid (min-max) agent does as well as max^n against baselines (35.5% vs 35.0%). Head to head, one max^n agent among three paranoid ones wins 20.8%, and one paranoid agent among three max^n ones wins 33.3% (96 games each, wide intervals). Assuming the worst costs little in a 4-player game where the robber and blocking are the main ways to hurt someone.
5. **Two honest negatives.** (a) The max^n placement optimizer did *not* beat pip-count placement: 23.0% [19.1%, 27.4%] vs 25%. Its picks average about 3 fewer pips (17.8 vs 20.8 over 40 boards). This is because the end-of-setup W rewards open spots and ports, not just production. (b) The mirror check shows a seat effect: seat 4 wins 32.5% [25.7%, 40.1%] over 160 games, against 22.5% for each other seat. Seat 4 is the only seat with two consecutive picks in the snake draft. Paired seeds with seat rotation cancel this in every other experiment.

**Verification.** The solver matched an independent brute-force expectimax exactly on 200/200 random 3-player states (N=1, exact dice, full input set). All 13 hand-checkable scenarios pass. Invariants held in 10,000 random-policy games and in every experiment game. Every executed trade had both ΔV > ε.

## Headline: horizon sweep

### E2a. Horizon sweep: one MPC (scenario dice, K=16, max^n) vs three baseline players

*Concept: CFTOC + receding horizon; horizon vs compute (headline).*

| Configuration | Games | Win rate [95% CI] | Mean VP at end | Turns to win | ms / move | Nodes / move |
|---|---|---|---|---|---|---|
| MPC N=0 (greedy) | 400 | 31.5% [27.1%, 36.2%] | 6.98 | 83.0 | 1 | 4 |
| MPC N=1 | 400 | 35.0% [30.5%, 39.8%] | 7.39 | 83.3 | 212 | 572 |
| MPC N=2 | 120 | 32.5% [24.8%, 41.3%] | 7.26 | 80.8 | 1071 | 2944 |
| MPC N=3 | 32 | 37.5% [22.9%, 54.7%] | 7.03 | 83.4 | 4018 | 12514 |

Timing note: ms per move were measured while both CPU cores were busy with other experiments, so absolute times are inflated; the growth with N is the meaningful part. In the browser, with nothing else running, N=1 with K=16 took a median of 0.12 s per move and at most 0.5 s.

### E2b. Horizon sweep vs three MPC players at N=1 (K=8)

*Concept: Horizon vs compute against perfect-thinker opponents.*

| Configuration | Games | Win rate [95% CI] | Mean VP at end | Turns to win | ms / move |
|---|---|---|---|---|---|
| MPC N=0 vs 3x MPC N=1 | 96 | 17.7% [11.4%, 26.5%] | 6.45 | 91.2 | 0 |
| MPC N=1 vs 3x MPC N=1 | 96 | 21.9% [14.8%, 31.1%] | 7.14 | 92.0 | 111 |
| MPC N=2 vs 3x MPC N=1 | 96 | 37.5% [28.5%, 47.5%] | 7.51 | 98.5 | 660 |
| MPC N=3 vs 3x MPC N=1 | 32 | 37.5% [22.9%, 54.7%] | 7.06 | 87.8 | 2767 |

### E8. Prediction error: predicted vs realized VP (from the E2a games)

*Concept: open-loop prediction vs closed-loop outcome.* Mean absolute error between the VP the plan predicted for the agent after k more of its own turns and the VP it actually had then.

| Horizon | Lead 1 turn | Lead 2 turns | Lead 3 turns |
|---|---|---|---|
| MPC N=1 | 0.40 [0.39, 0.41] (n=8176) | - | - |
| MPC N=2 | 0.41 [0.39, 0.43] (n=2432) | 0.58 [0.56, 0.61] (n=2312) | - |
| MPC N=3 | 0.38 [0.34, 0.42] (n=619) | 0.54 [0.50, 0.59] (n=587) | 0.66 [0.61, 0.71] (n=555) |

## Other experiments

### E1. Placement: MPC draft (max^n, depth 2) vs pip-count draft; everyone plays baseline in-game

*Concept: Optimization over a finite input set (setup as a max^n game).*

| Configuration | Games | Win rate [95% CI] | Mean VP at end | Turns to win | ms / move |
|---|---|---|---|---|---|
| Pip-count placement (control) | 400 | 25.0% [21.0%, 29.5%] | 7.25 | 84.3 | 0 |
| MPC placement + baseline play | 400 | 23.0% [19.1%, 27.4%] | 7.04 | 82.7 | 0 |

The control row is exactly 25% by construction: with identical policies in all four seats, each seed's four seat rotations replay the same game. Diagnosis of the MPC draft: over 40 boards its two settlements average 17.8 pips, against 20.8 for pip-count placement, because the end-of-setup W also rewards open spots, ports and starting cards.

### E3. Terminal cost ablation: VP only vs V_f (spec) vs V_f + cost-to-go extensions

*Concept: Terminal cost as approximate cost-to-go (HW6).*

| Configuration | Games | Win rate [95% CI] | Mean VP at end | Turns to win | ms / move |
|---|---|---|---|---|---|
| VP only, N=0 | 400 | 4.5% [2.9%, 7.0%] | 4.77 | 81.5 | 0 |
| V_f spec, N=0 | 400 | 19.5% [15.9%, 23.7%] | 6.50 | 86.7 | 0 |
| V_f + ext, N=0 | 400 | 31.5% [27.1%, 36.2%] | 6.98 | 83.0 | 1 |
| VP only, N=1 | 80 | 12.5% [6.9%, 21.5%] | 5.54 | 92.4 | 34 |
| V_f spec, N=1 | 80 | 20.0% [12.7%, 30.0%] | 6.40 | 89.4 | 62 |
| V_f + ext, N=1 | 80 | 32.5% [23.2%, 43.4%] | 7.21 | 83.5 | 93 |

### E4. Dice model at N=1: certainty-equivalent vs scenario (K=4, 16); exact chance nodes are compared per decision in E4d

*Concept: Stochastic MPC: nominal, sample-average, exact expectation.*

| Configuration | Games | Win rate [95% CI] | Mean VP at end | Turns to win | ms / move |
|---|---|---|---|---|---|
| Nominal (certainty equivalent) | 400 | 25.8% [21.7%, 30.3%] | 7.02 | 88.1 | 8 |
| Scenario K=4 | 200 | 33.0% [26.9%, 39.8%] | 7.14 | 85.7 | 51 |
| Scenario K=16 (same games as E2a N=1) *(same games as E2a/N1)* | 400 | 35.0% [30.5%, 39.8%] | 7.39 | 83.3 | 212 |

### E4d. Dice model quality at N=1 on 12 sampled positions (4 players): agreement with exact chance nodes

*Concept: Stochastic MPC approximations vs exact expectation.*

| Setting | Same plan as exact | Mean value lost (W units) | ms / decision |
|---|---|---|---|
| Nominal (certainty equivalent) | 50.0% | 0.134 | 8 |
| Scenario K=4 | 50.0% | 0.442 | 35 |
| Scenario K=16 | 91.7% | 0.001 | 151 |
| Scenario K=64 | 91.7% | 0.001 | 620 |
| Exact chance nodes (reference) | 100.0% | 0.000 | 97583 |

### E5. Opponent model: max^n vs paranoid (robust min-max)

*Concept: Robust MPC.*

| Configuration | Games | Win rate [95% CI] | Mean VP at end | Turns to win | ms / move |
|---|---|---|---|---|---|
| Paranoid MPC N=1 vs baselines | 200 | 35.5% [29.2%, 42.3%] | 7.17 | 84.7 | 87 |
| max^n MPC N=1 vs 3 paranoid MPC N=1 (K=8) | 96 | 20.8% [13.9%, 30.0%] | 6.94 | 94.5 | 50 |
| Paranoid MPC N=1 vs 3 max^n MPC N=1 (K=8) | 96 | 33.3% [24.7%, 43.2%] | 7.64 | 94.8 | 52 |

### E5d. Opponent inner depth inside the tree (N=1, K=16): one-step vs one-round own lookahead

*Concept: Approximation of the perfect-thinker model.*

| Setting | Agent choice changed vs depth 0 | ms / decision |
|---|---|---|
| Inner depth 0 (default) | - | 132 |
| Inner depth 1 | 16.7% | 786 |

### E6. Trading: four MPC N=1 players (K=8), trading off vs on; one proposer vs three responders

*Concept: Coupled constraints (both sides must gain).*

| Configuration | Games | Win rate | Trades / game | Offers accepted | Refusals of the leader / game | Turns (mean) | ms / move |
|---|---|---|---|---|---|---|---|
| Trading off | 32 | by seat: 12.5% / 25.0% / 12.5% / 50.0% | 0.0 | - | 0.00 | 84.5 | 51 |
| Trading on | 32 | by seat: 12.5% / 25.0% / 37.5% / 25.0% | 27.0 | 23.9% | 10.63 | 63.8 | 59 |
| Only the tested seat proposes; others only respond | 32 | 53.1% [36.4%, 69.1%] | 9.1 | 24.0% | 8.22 | 74.1 | 62 |

"Refusals of the leader" counts offers proposed by the player currently leading on VP that the responder refused.

### E7. Mirror check: four identical MPC N=1 players (K=8), no trading

*Concept: Seat-order bias.*

| Configuration | Games | Seat 1 | Seat 2 | Seat 3 | Seat 4 | Draws |
|---|---|---|---|---|---|---|
| 4x MPC N=1 | 160 | 22.5% [16.7%, 29.6%] | 22.5% [16.7%, 29.6%] | 22.5% [16.7%, 29.6%] | 32.5% [25.7%, 40.1%] | 0 |

### E9. Pruning: top-M input set vs the full input set (N=1, nominal dice, 12 positions)

*Concept: Approximate (truncated) input set.*

| Setting | Same plan as full set | Mean value lost (W units) | ms / decision |
|---|---|---|---|
| Top M = 4 | 58.3% | 0.126 | 4 |
| Top M = 8 | 66.7% | 0.299 | 7 |
| Top M = 16 | 75.0% | 0.275 | 11 |
| Full input set (reference) | 100.0% | 0.000 | 812 |

## Verification (Section 5b)

- **Brute-force check of the solver:** 200 of 200 random 3-player states matched exactly (same plan, max value difference 1.4e-14), with N=1, exact dice, no truncation, 5.5 plans per state on average. With truncation on (top M=8, opponents top 6), the solver picked the brute-force optimum in 98.0% of states; mean value lost 0.0099 W units.
- **Scenarios:** 13 hand-checkable positions in `tests/scenarios.js`, all passing (run `node tests/scenarios.js`).
- **Invariants:** checked after every setup step and every turn in 10,000 random-policy games (`node tests/engine_test.js 10000`) and in every experiment game.
- **Trades:** every executed trade in the recorded test games had both ΔV > ε (`tests/trade_setup_test.js`); experiment games assert the same rule.
