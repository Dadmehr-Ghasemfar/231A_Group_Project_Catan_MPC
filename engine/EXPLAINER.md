# Catan as Model Predictive Control: how the agent works

This note maps every part of the agent to the MPC vocabulary from ME C231A / EE C220B. It assumes you know MPC but have not read the code. Function names in `code font` are in `catan_core.js` (source split across `src/`). Results are in `RESULTS.md`.

**Central question.** How much does lookahead buy before the randomness washes it out? The controller looks $N$ rounds ahead, plays one move, observes the dice and the other players, and re-solves.

---

## 1. The game as a constrained, disturbed dynamical system

| MPC object | In this project | Code |
|---|---|---|
| State $x_k$ | Board and robber, every player's roads, settlements and cities, all hands, the bank, ports owned, longest-road holder, VP, whose turn it is | `newState`, `cloneState` |
| Input $u_k$ | A *turn plan*: an ordered list of bank/port trades and builds, or "save" | `generatePlans` |
| Stochastic disturbance $d_k$ | The dice sum (and the random card stolen after a 7) | `rollDice`, `rollOutcomes` |
| Strategic disturbance $w_k$ | The other players' turn plans, discards and robber moves | `opponentChoice`, `chooseRobberByValue`, `cheapDiscard` |
| Dynamics $x_{k+1}=f(x_k,u_k,w_k,d_k)$ | The rules engine | `doAction`, `produce`, `doEndTurn` |
| Constraints | Nonnegative hands after costs, distance and connectivity rules, piece limits (15/5/4), bank limits (19 per type), robber rules | `illegalReason`, `checkInvariants` |
| Coupled constraint | A player trade needs the other side's agreement: $\Delta V_{\text{resp}}>\varepsilon$ | `answerOffer` |

**Information assumptions (stated explicitly).** All hands are open, so the state is fully observed (perfect information). Development cards and largest army are excluded because they add hidden information. With open hands, the only uncertainty is the dice and what the other players will do.

**One step $k$ is one player-turn.** A *round* is one turn for each of the 4 players. The horizon $N$ counts rounds.

## 2. The input set $\mathcal{U}(x)$ and recursive feasibility

A plan is a sequence of up to 4 builds. Each build is funded, if needed, by bank or port trades chosen by a fixed rule: give the resource with the most surplus after paying its rate, and receive the first missing resource (`fundingTrades`). So the controller always pays at the best rate it owns (2:1 port, 3:1 port, else 4:1). Two "trade toward a target" plans are added: trades that move the hand toward a city or a settlement without building. Plans that reach the same state are merged.

- **Full input set** $\mathcal{U}(x)$: every distinct end state reachable this way (`generatePlans` with `maxPlans = Infinity`, `spotsPerType = Infinity`).
- **Truncated input set** $\mathcal{U}_M(x)$: keep the top 3 vertices or edges per build type at each step, then the top $M=8$ plans by the one-step value. "Save" is always kept.

**Recursive feasibility holds by construction.** "Save" (do nothing) is feasible in every state, so $\mathcal{U}(x)\neq\emptyset$ for all reachable $x$, and the controller can never get stuck. Hard constraints are enforced in the input set itself. An infeasible plan is never generated, and the engine asserts legality of every executed action.

## 3. Cost: terminal value, relative objective, stage reward

**Per-player terminal value** (the build plan's $V_f$):

$$V_f(i) = \mathrm{VP}_i + \alpha\, P_i + \beta\, S_i - \gamma\, \max(0,\ H_i - 7) + 100\cdot\mathbb{1}[\text{$i$ has won}]$$

- $P_i$ is resource-weighted expected production per round, with ports counted:
  $P_i = n_P \sum_r u_{i,r}\, \mathbb{E}[\text{cards of } r \text{ per roll}]$, where $u_{i,r} = w_r + \bar w\,(1/\text{rate}_{i,r} - 1/4)$ adds the extra conversion value of a 3:1 or 2:1 port over the 4:1 bank. The robbed hex produces nothing.
- The scarcity weights are $w_r \propto (\text{uses of } r \text{ in the road, settlement and city recipes}) / (\text{pips of } r \text{ on this board})$, normalized to mean 1. Sheep is cheap; ore and wheat are dear.
- $S_i$ counts open legal settlement spots reachable with at most 2 new roads (`openSpotsWithinTwoRoads`). $H_i$ is the number of cards in hand.
- The weights are $\alpha=2,\ \beta=0.3,\ \gamma=0.2$, as specified. Light tuning on training seeds (1000 to 3999) did not move win rates outside the noise, so they were kept.

**Relative objective.** Only winning counts, so player $i$ maximizes its lead over the strongest rival:

$$W_i(x) = V_f(i) - \max_{j\neq i} V_f(j).$$

The stage reward is $r_k = W_i(x_{k+1}) - W_i(x_k)$. Over the horizon it telescopes:

$$\sum_{k=0}^{N-1} r_k = W_i(x_N) - W_i(x_0),$$

so maximizing the summed stage reward is the same as maximizing $W_i$ at the horizon. A finished game is absorbing. The $+100$ win term makes the winner's $W$ about $+100$ and every loser's about $-100$. This is why players refuse trades that hand a near-winner its last card (`tests/scenarios.js` S2, S10).

### 3.1 A finding about the terminal cost, and the extension we added

With $V_f$ exactly as specified, the agent was *worse* than a scripted baseline on training seeds (about 20% wins against three baselines at $N=0$, versus 25% chance). Two structural reasons:

1. **Cards in hand are worth nothing in $V_f$**, apart from the over-7 penalty. A short-horizon controller therefore spends cards on anything with a small positive value. Examples: a 4:1 trade for a road that adds one spot, or trading away the ore it was saving for a city. Only a horizon long enough to *see* the next build can value the cards.
2. **$\beta S_i$ falls when you build a settlement**, because the new settlement removes its own spot and blocks its neighbours. So the spot term argues *against* expanding.

This is the HW6 lesson in miniature: the terminal cost must approximate the cost-to-go, or a short horizon behaves badly. We added two cost-to-go terms. Both are on by default and both can be switched off (Settings, Terminal cost):

$$V_f^{+}(i) = V_f(i) + \kappa \sum_r u_{i,r}\,\min(h_{i,r},\,c_r) + \eta\, \max_{v \in \mathcal{R}_i} 0.5^{\,d_i(v)}\, n_P \sum_{h \ni v} \Pr(\text{num}_h)\, u_{i,\text{res}_h}$$

- **Useful cards** ($\kappa=0.3$): a card is worth its unit value $u_{i,r}$, capped at what a city or settlement can use, $c = (1,1,1,2,3)$ for (wood, brick, sheep, wheat, ore). Hoarding beyond the cap is worth nothing.
- **Best reachable spot** ($\eta=1$): the production a settlement would add at the best open spot reachable with at most 2 new roads, halved for each road still needed. This gives roads their option value.

The terminal-cost ablation (experiment E3) compares VP only, $V_f$ as specified, and $V_f^{+}$ at $N=0$ and $N=1$. The deviation from the build plan is deliberate, named, and measured. Every experiment table says which terminal cost it used.

## 4. The finite-horizon problem (CFTOC) and its Bellman recursion

For the deciding player $i$ at the current state $x$ (already rolled):

$$J_k^\star(x) = \max_{u \in \mathcal{U}_M(x)}\ \mathbb{E}_{d}\Big[\, J^\star_{k+1}\big(f(x,u,\pi_{\text{opp}}(x),d)\big) \Big], \qquad J^\star_N(x) = W_i(x).$$

$k$ counts the deciding player's own decisions. The tree is: its plan now, then for each of the other three players a roll (chance node) and a reply (opponent node), then its own roll and decision one round later, and so on. After its $N$-th future decision, the leaf value is $W_i$. With $N=0$ the controller is greedy: it maximizes $W_i$ right after its own plan.

The problem is solved by **backward (Bellman) recursion over the tree** (`turnStart` → `opponentDecision` / `rootDecision` → `afterTurn` → `leafValue`). Values are backed up as *vectors*, one $W_j$ per player, so each mover can choose by its own component. This is the max$^n$ backup.

**Opponent model $\pi_{\text{opp}}$** (Settings, Opponent model):

- **max$^n$, the default ("perfect rational opponents").** Inside the tree, each opponent $j$ picks the plan in its own $\mathcal{U}_M$ that maximizes its own $W_j$ with the same evaluator. Every player in the tree is the same kind of thinker as the controller. The code can assert that each opponent's chosen plan is the best for that opponent among its candidates (`checkConsistency`, used in the brute-force check and scenario S13).
- **Paranoid = robust (min-max) MPC.** All opponents are treated as one adversary that picks the plan minimizing the controller's $W_i$ (and robber moves that hurt it). This is the worst-case version from lecture. It is more pessimistic than reality, because real opponents care about their own score.

**Inner depth (a compute approximation, measured).** Opponents inside the tree look one step ahead: they maximize $W_j$ right after their plan. Experiment E5d measures how often the controller's choice changes when opponents instead use a one-round lookahead of their own (inner depth 1).

## 5. Stochastic MPC: three dice models

| Setting | Lecture concept | What the chance node does |
|---|---|---|
| `nominal` | Certainty-equivalent MPC | Replaces the roll by its expectation: every player receives $\sum_{s\neq 7}\Pr(s)\cdot\text{production}(s)$ (fractional cards). No 7s, no robber. One branch. |
| `scenario` (default, $K=16$) | Scenario / sample-average MPC | Draws $K$ dice sequences once per decision and shares them across all candidate first plans (common random numbers). The value of a first plan is the average over the $K$ paths. |
| `exact` ($N\le 1$ only) | Exact expectation | Branches on all 11 sums with their probabilities. After a 7 it also branches on the stolen card. Identical outcomes are merged. |

**Non-anticipativity.** The first plan $u_0$ is shared by all $K$ scenarios, so the executed decision cannot depend on future dice. That is what makes the closed loop implementable. At $N\ge 2$, the controller's *later* decisions inside one scenario path are chosen knowing that path's future dice (scenario-wise recourse). This biases values upward. At $N=1$ there is no such bias, because the last decision only uses the roll it has just seen. Experiment E4d compares nominal and scenario ($K=4,16,64$) against exact chance nodes at $N=1$, by decision agreement and value lost against compute time.

**A 7 inside the tree.** Discards use a cheap fixed rule (`cheapDiscard`: drop the type with the most cards above what a city or settlement needs). The roller places the robber to maximize its own $W$ (paranoid opponents: to minimize the controller's $W$). The steal is random (a chance branch in exact mode, a sampled card in scenario mode). The *real* discards of an MPC player use a better rule: choose the discard set that keeps the most one-round certainty-equivalent value (`lookaheadDiscard`).

## 6. Receding horizon, and open loop vs closed loop

Each turn the controller solves the $N$-round problem, executes **only the first plan**, observes the real dice and the other players' real moves, and solves again next turn (`makeMpcPolicy().chooseTurn`).

Every solve also returns the **predicted VP trajectory**: the expected VP of every player after each of the controller's next $N$ turns under the optimal tree policy. The Inside the MPC tab draws this open-loop prediction (dashed) against what actually happened in closed loop (solid). Experiment E8 (inside E2a's rows) reports the mean absolute error between predicted and realized VP by lead time and $N$. This is the analogue of HW6's open-loop vs closed-loop comparison.

**Compute and iterative deepening.** In the browser each MPC move has a time budget (default 2 s). The solver solves $N=0, 1, 2, \dots$ in turn up to the chosen horizon, keeps the deepest completed solve, and reports the **effective $N$ reached**. Experiments use a fixed $N$ with no clock, so they are reproducible. Logged GUI decisions store the $N$ reached, so "Re-run solver on this state" reproduces them exactly.

## 7. Trading between perfect thinkers (coupled constraints)

On its turn the active player may propose trades to any single opponent: 1 or 2 cards for 1 or 2 cards, of different types on each side (`enumerateOffers`). A trade executes only under **individual rationality**:

$$\Delta V_{\text{prop}} > \varepsilon \quad\text{and}\quad \Delta V_{\text{resp}} > \varepsilon,\qquad \varepsilon = 0.01,$$

where each $\Delta V$ is computed by *that player's own* MPC (same evaluator, its own horizon) as the change in its optimal value $J^\star$ from the trade. For the responder, the value is computed from its own perspective while the proposer is still mid-turn (`positionValue`). Because $W$ is relative, a trade that helps both sides in absolute terms is still refused if it helps the leader more. The Trades tab shows these refusals ("helps the leader, who is at 8 VP").

**Protocol (`rankOffers`, `answerOffer`).**

1. Enumerate every legal offer, typically 100 to 300.
2. **Screen** them with a cheap one-round certainty-equivalent check for both sides (a pruning step only).
3. Price the best 3 with the proposer's full MPC.
4. Ask responders in order of $\Delta V_{\text{prop}}$. The first acceptance executes, and it is the best accepted offer among those priced.
5. Re-plan, with at most 3 trades per turn.

Every offer is logged with both $\Delta V$s and the outcome. Every experiment asserts that each executed trade had both $\Delta V > \varepsilon$.

*Approximations (compute):* the screen and the top-3 pricing limit which offers get asked. Inside the search tree, players do not trade with each other; trades happen only at real decision points. Trading is still a large share of a turn's compute.

## 8. Setup placement as a max$^n$ game

The vertex score is (`vertexScore`):

$$v(s) = \sum_{h\ni s} \text{pips}(h)\, w_{\text{res}(h)} + 0.5\cdot\#\text{distinct resources} + [\text{completes wood/brick}] + [\text{completes ore/wheat}] + \text{port value}.$$

The 8-pick snake draft (1-2-3-4-4-3-2-1) is solved by max$^n$ search (`chooseSetupMaxn`). Each picker chooses among its top 12 vertices to maximize its own $W$ *at the end of setup*. Picks beyond the search depth are filled greedily by $v(s)$, which plays the role of a terminal cost for the draft. Iterative deepening runs within the time budget in the browser; experiments use a fixed depth of 2. The Placement tab shows the heatmap of $v(s)$ next to the pip count, with both drafts marked.

## 9. How the logic is verified

| Check | What it shows | Where |
|---|---|---|
| Brute-force solver check | On 200 random 3-player states (N=1, full input set, exact dice), the solver's plan and value equal an independent naive expectimax exactly. It also reports how often the truncated solver picks a different plan, and how much value that loses. | `tests/bruteforce.js` → `logs/bruteforce_3p_N1.json` |
| 13 hand-checkable scenarios | Win with the city at 9 VP; refuse the trade that hands a 9-VP rival its last card; discard sheep and keep city cards; robber on the leader's best hex; save for the city; N=0 misses the two-turn plan that N=1 finds; best settlement spot; pay with the 2:1 port; longest road for the win; refuse a generous offer from the leader; accept a fair trade between trailing players; reproducibility; max$^n$ consistency. | `tests/scenarios.js` |
| Invariants every turn | Every resource totals 19 across hands and bank; no negative hands; VP equals the structures on the board; longest road recomputed from scratch; piece limits; distance rule. Checked in 10,000 random-policy games and in every experiment game. | `checkInvariants`, `tests/engine_test.js` |
| Evaluator sanity | Each term moves the right way, all else equal (more VP, production or a better port never lowers it; a stronger rival lowers $W$). | `tests/eval_test.js` |
| Trade rule | Every executed trade in recorded games had both $\Delta V>\varepsilon$; at most 3 per turn. | `tests/trade_setup_test.js` |
| Decision trace | `explain(state)` returns the candidates with backed-up values and term breakdowns, the principal variation, and which term decided between the top two plans. | Inside the MPC tab |
| Reproducibility | Same seed gives the same board, dice and steals, in node and in the browser (separate seeded streams for board, dice and steals, so the dice do not depend on the policies). Re-solving a logged state reproduces the logged plan and value. | `createGame`, "Re-run solver" button |

## 10. Where each course concept shows up

| Concept | Code | GUI | Results |
|---|---|---|---|
| CFTOC + dynamic programming | `solveFixed`, `rootDecision`, `turnStart` | Inside the MPC: candidate table with backed-up values | E2a, E2b |
| Receding horizon | `makeMpcPolicy().chooseTurn` | Inside the MPC: predicted (open loop) vs actual (closed loop) | E8 |
| Terminal cost as cost-to-go | `valueTerms`, `EVAL_PRESETS` | Settings: terminal cost; candidate table term columns | E3 |
| Robust MPC (min-max) | `oppModel: 'paranoid'` | Settings: opponent model; seat "Robust MPC" | E5 |
| Stochastic MPC | `rollOutcomes` (nominal / scenario / exact) | Settings: dice model, K | E4, E4d |
| Constraints, recursive feasibility | `generatePlans` (save always feasible), `illegalReason` | Play: illegal clicks are refused with a reason | invariants |
| Coupled constraints | `answerOffer` | Trades tab | E6 |
| Prediction error | `trackPrediction` | Inside the MPC chart | E8 |
| Horizon vs compute | iterative deepening in `solve` | "Horizon reached N = …", nodes, ms | E2a (headline) |

## 11. Every place a compute limit weakens the "perfect thinker" model

| Approximation | Where | Measured by |
|---|---|---|
| Top-$M$ input set ($M=8$; 3 spots per build type) | `generatePlans` | Brute-force truncation agreement; E9 |
| Opponents look one step ahead in the tree | `opponentChoice` | E5d (inner depth 0 vs 1) |
| Scenario dice ($K=16$) instead of the exact expectation; recourse is anticipative at $N\ge2$ | `rollOutcomes` | E4d |
| Exact chance nodes only for $N\le1$ | `solveFixed` | E4d timing |
| No player trades inside the tree; offers screened and only the best 3 priced | `rankOffers` | E6 |
| Fixed discard rule inside the tree | `cheapDiscard` | not separately measured |
| Placement search depth 2 (experiments) | `chooseSetupMaxn` | E1 |
| Opponents in E2b/E5/E6/E7 use $K=8$ to fit the compute budget | `run_experiments.js` | stated in each table |
