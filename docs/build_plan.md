# Build Plan: Multiplayer Catan as MPC (interactive web app + optimal strategy)

You are building the deliverable for a 5-person graduate project in ME C231A / EE C220B (Model Predictive Control, UC Berkeley). The project frames 4-player Catan, with player-to-player trading, as an MPC problem. The dice are the stochastic disturbance and the other players are strategic disturbances. The controller looks N turns ahead, plays one move, and re-solves. Build a working game, a strong MPC agent, baselines, and experiments that answer the project's central question:

**How much does lookahead buy before the randomness washes it out?** (Expected result: win rate rises with horizon N, then plateaus. Where it plateaus is the finding.)

The team will read your code and results to understand and present the method, so clarity beats cleverness everywhere.

**Four non-negotiable priorities:**

0. **Logic comes first, visuals second.** Most of the effort goes into the correctness and clarity of the decision logic: the rules, the evaluator, the search, the trade rule. A plain GUI on verified logic beats a polished GUI on unverified logic. Every decision the agent makes must be traceable: given a logged state, anyone can re-run the solver and see exactly which values led to the choice. Section 5b defines how the logic is verified.
1. **This is a controls project, not a Catan bot.** Every design choice must be an explicit, named concept from the course (Section 6), and the GUI and write-up must make each one visible. A strong agent built from ad hoc heuristics fails the assignment.
2. **Every player is a perfect thinker.** Opponents are modeled as rational optimizers using the same model as the agent, never as random or scripted players, except in the baseline matchups. Weaken this only where compute forces it, say exactly where, and measure what it costs.
3. **Trades happen only when both sides gain.** A trade executes only if each party's own evaluation says it strictly improves its position (Section 4).

## 1. Deliverables

1. `catan.html`: one self-contained file (vanilla JavaScript, inline CSS, SVG rendering, no external libraries, no network calls, no build step). It must run when opened locally and inside a sandboxed iframe.
2. `catan_core.js`: the engine, policies and solver as plain JavaScript with no DOM access, identical to the code inlined in `catan.html`. Runnable headless with `node` for tests and experiments.
3. `run_experiments.js`: a Node script that runs the experiment suite (Section 8) and writes `results.json`.
4. `RESULTS.md`: experiment tables with 95% confidence intervals, plus 3 to 5 plain-language takeaways.
5. `EXPLAINER.md`: maps every part of the agent to MPC vocabulary (Sections 5 and 6), written for classmates who know MPC but have not read the code. Use LaTeX for math.

## 2. Game rules (base Catan, 4 players)

- **Players:** 4 by default. Support 3 as a setting. 5 to 6 players needs the 30-hex extension board and the special building phase, so treat it as a stretch phase (Section 10).
- **Board:** standard 19-hex board: 4 wood, 4 sheep, 4 wheat, 3 brick, 3 ore, 1 desert, standard number tokens, and 9 ports (four 3:1, five 2:1, one per resource). Random legal layout from a seed, with no 6 and 8 on adjacent hexes. Include the fixed beginner layout too.
- **Setup:** snake order 1-2-3-4-4-3-2-1. Each placement is a settlement plus an adjacent road. The second settlement collects one of each adjacent resource.
- **Turn:** roll, everyone collects, then the active player takes any sequence of trades and builds, then ends the turn.
- **Builds:** road = wood + brick, settlement = wood + brick + wheat + sheep, city = 3 ore + 2 wheat. Piece limits are 15 roads, 5 settlements, 4 cities per player. Use the standard distance rule and road connectivity rules. Bank resource limits are 19 per type.
- **Trading:** bank 4:1, ports 3:1 and 2:1, and player-to-player trades on the active player's turn (Section 4).
- **Robber on a 7:** anyone holding more than 7 cards discards half, rounded down, choosing which cards. The roller moves the robber and steals one random card from a chosen player touching that hex. A robbed hex produces nothing.
- **Longest road:** 2 VP, included.
- **Development cards and largest army are excluded.** They add hidden information, and the agent assumes perfect information. State this assumption in the explainer.
- **Open hands:** all hands are visible to all players (perfect information). In real Catan, careful players can track most cards anyway.
- **Win:** first to 10 VP. The VP target is a setting. Cap games at 400 turns and record a draw if the cap is hit.
- **Randomness:** everything random comes from one seeded PRNG (for example mulberry32). The same seed must reproduce the same board, dice and steals.

## 3. Code architecture (inside `catan_core.js`)

- `rng`: seeded PRNG plus helpers.
- `board`: hex, vertex, edge and port geometry, adjacency tables and production lookup, all precomputed once.
- `rules`: pure functions `legalActions(state)`, `applyAction(state, action)`, `rollDice(state, rng)`, `isTerminal(state)`. State is a plain object that can be cloned cheaply. Assert that hands never go negative, that resources are conserved between players and the bank, and that every applied action is legal.
- `policies`: a common interface, `chooseSetup(state)`, `chooseTurn(state)`, `respondToTrade(state, offer)`, `chooseDiscard(state)` and `chooseRobber(state)`.
- `solver`: the MPC (Section 5).
- `experiments`: a batch game runner with paired seeds and seat rotation.

Code style: simple, readable code with descriptive variable names and one statement per line. Avoid clever one-liners. Keep comments minimal, because explanations belong in `EXPLAINER.md`.

## 4. Trading between perfect thinkers

- **Offers:** on its turn the active player may propose trades to any single opponent. An offer gives up to 2 cards and receives up to 2 cards, and can be 1:1, 1:2, 2:1 or 2:2, all of different resource types between the two sides. Enumerate every legal offer.
- **Acceptance rule (individual rationality):** a trade executes only if ΔV_proposer > ε and ΔV_responder > ε, where each ΔV is computed by that player's own evaluator (Section 5), from its own perspective. Use the same evaluator and horizon as the agent so both sides are equally perfect. Start with ε = 0.01.
- **Relative value matters:** evaluations are relative to the other players (Section 5). This means players correctly refuse trades that help a near-winner, even when the trade helps both parties in absolute terms.
- **Proposer's choice:** among the offers that would be accepted, the proposer executes the one with the largest ΔV_proposer, then re-plans. Allow at most 3 player trades per turn.
- **Logging:** log every offer considered, both ΔVs and the outcome. In every experiment run, assert that every executed trade had both ΔV > ε at the moment it was evaluated.

## 5. MPC formulation (implement exactly this, then document it in EXPLAINER.md)

- **State x_k:** board, robber, all players' structures, hands, ports owned, longest-road holder, VP, and whose turn it is.
- **Input u_k:** a turn plan, meaning an ordered set of trades (bank, port or accepted player trade) and builds, or "save". Enumerate the plans, dedupe them by resulting state, and keep the top M (default 8) by the evaluator. Building a settlement includes choosing its vertex, and only the top few vertices by value are kept.
- **Disturbances:** the dice d_k (stochastic) and the other players' turn plans, discards and robber moves (strategic).
- **Constraints:** nonnegative hands after costs, placement rules, piece limits and bank limits. Player trades carry a coupled constraint: they need the counterparty's agreement (ΔV_responder > ε).
- **Per-player value:** let V_f(i) be the terminal value for player i:

  V_f(i) = VP_i + α · (resource-weighted expected production per round, ports counted) + β · (open legal settlement spots within 2 roads) − γ · (cards above 7)

  Start with α = 2, β = 0.3, γ = 0.2, and tune lightly on training seeds only. Resource weights come from scarcity: (how often the resource appears in build recipes) ÷ (total pips of that resource on this board), normalized to a mean of 1.
- **Relative objective:** since only winning counts, each player i maximizes its position relative to the strongest rival:

  $$W_i(x) = V_f(i) - \max_{j \neq i} V_f(j)$$

  Stage reward is the change in W_i, and terminal reward is +100 for a win.
- **Opponent model** (setting; the default is max^n):
  - **max^n (perfect rational opponents):** inside the search tree, each opponent picks the plan that maximizes its own W_j, by the same evaluator. This is the "perfect thinker" assumption.
  - **Paranoid (robust MPC):** all opponents are treated as one adversary minimizing the agent's W. This is the worst-case, min-max version from lecture, and it is more pessimistic than reality.
  - For compute, opponents inside the tree may use a shallower search than the agent (default: one-step lookahead with the evaluator). Report the inner depth, and at small N measure how much a deeper inner search changes the agent's choices.
- **Recursion (write this out in the explainer):**

  $$J_k^\star(x) = \max_{u} \; \mathbb{E}_{d}\Big[ r(x,u) + J^\star_{k+1}\big(f(x, u, \pi_{\text{opp}}(x), d)\big) \Big], \qquad J_N^\star = W_i$$

  Here π_opp is the max^n or paranoid response.
- **Dice models**, as a setting:
  - (a) *Nominal (certainty equivalent):* use expected income, with fractional resources allowed inside the plan.
  - (b) *Scenario:* K sampled dice sequences (default K = 16), shared across all candidate plans (common random numbers).
  - (c) *Exact chance nodes:* 11 sums weighted by probability, only for N ≤ 1.
- **Horizon:** N counts full rounds (all 4 players move once).
- **Receding horizon:** execute only the first turn plan, observe the real dice and the other players' moves, and re-solve.
- **Speed:** keep the top-M plans per player, use a per-move time budget (default 2 s in the browser) with iterative deepening, and report the effective N reached.
- **Instrumentation:** the solver returns the chosen plan, the value of each candidate, the trades offered and their ΔVs, the predicted VP trajectory for all players, and nodes searched.

## 5b. Verifying the logic (required before any experiment is reported)

- **Brute-force check of the solver:** on small cases (N = 1, M not truncated, exact dice), compare the solver's chosen plan and value with an independent brute-force enumeration over every plan and dice outcome. They must match exactly on 200 random states. Repeat with truncation on to measure how often pruning changes the answer.
- **Hand-checkable scenarios:** build at least 12 small test positions where the correct move can be worked out on paper, each with its expected answer and a one-line reason. For example:
  - The agent holds city resources at 9 VP and should build the city and win.
  - The agent should refuse a 1:1 trade that hands a rival at 9 VP the last card they need.
  - The agent should discard its least valuable cards on a 7.
  - The agent should place the robber on the leader's best hex, not the nearest rival's.
  - The agent should save for a city rather than build a low-value road.
  - At N = 0 the agent misses a two-turn plan that N = 1 finds.
  
  These live in `tests/scenarios.js` and run on every build.
- **Invariants checked in every simulated turn:** resources are conserved (players plus bank stay at 19 per type), hands stay nonnegative, VP matches the structures on the board, longest road is recomputed from scratch, and every executed trade had both ΔV > ε.
- **Evaluator sanity:** W_i is monotone in the obvious directions. More VP, more production or a better port never lowers it, all else equal. Unit-test each term.
- **Max^n consistency:** inside the tree, an opponent's chosen plan must be the best for that opponent among its candidates under the stated evaluator (assert it).
- **Decision trace:** for any turn, `explain(state)` returns the candidate plans, their backed-up values, the line of play the search expects (the principal variation), and which term of W_i decided between the top two plans. The Inside the MPC tab and the explainer are built on this function.
- **Reproducibility:** given a game seed and turn number, re-running the solver reproduces the logged decision exactly.

## 6. Course concepts the agent must use and show

Each item below needs (i) code that implements it, (ii) a place in the GUI or results where it is visible, and (iii) a paragraph in `EXPLAINER.md` tying it to the lecture version.

- **CFTOC and dynamic programming:** the N-round lookahead is a constrained finite-time optimal control problem, solved by backward (Bellman) recursion over the tree.
- **Receding horizon:** show the open-loop plan against the closed-loop trajectory each turn.
- **Terminal cost as approximate cost-to-go:** W_i stands in for the infinite-horizon value. Run the ablation (full evaluator vs VP only) to show the HW6 lesson: a good terminal cost lets a short horizon behave like a long one.
- **Robust MPC (min-max):** the paranoid opponent model, compared against max^n.
- **Stochastic MPC:** the three dice models map to certainty-equivalent MPC, scenario/sample-average MPC and exact expectation.
- **Constraints and recursive feasibility:** the input set depends on the state. "Save" is always feasible, so the controller is recursively feasible by construction. Trades are coupled constraints that need the counterparty's agreement.
- **Prediction error:** predicted vs realized VP trajectory, measured against N (the HW6 open-loop vs closed-loop analog).
- **Horizon vs compute:** win rate and time per move against N. This is the headline plot.

## 7. Setup placement optimizer

Score a vertex as v(s) = Σ over its adjacent hexes of P(number) × w(resource), plus a diversity bonus, a bonus for completing the wood/brick or ore/wheat pairs, and the value of an adjacent port given current production. Choose each pick in the 8-pick snake draft by max^n search: every player picks to maximize its own W at the end of setup, using the top 12 candidate vertices per pick and iterative deepening within the time budget. In the GUI, show a heatmap of v(s) next to the pip count, with each player's optimized picks marked.

## 8. Experiments (headless, `run_experiments.js`)

Use paired seeds throughout: the same boards and dice for every policy compared. Rotate each policy through all 4 seats so seat order cancels. Use 400 games per configuration by default (100 per seat). Chance level is a 25% win rate. Report win rate, mean turns to win, average VP at game end, and 95% CIs. Use separate seeds for tuning and for reported results.

1. **Placement:** one MPC-placement player vs three pip-count players, all using baseline in-play play.
2. **Horizon sweep (headline):** one Robust MPC at N = 0, 1, 2, 3 (and beyond if time allows) vs three baseline players, and separately vs three MPC players at N = 1. Plot win rate and time per move against N, and find the plateau.
3. **Terminal cost ablation:** full evaluator vs VP only, at fixed N.
4. **Dice model:** nominal vs scenario vs exact. Compare win rate against compute.
5. **Opponent model:** max^n vs paranoid agent, head to head and against baselines.
6. **Trading:** trading on vs off for everyone. Report trades per game, the share of offers accepted, how often players refuse to trade with the current leader, and the win-rate effect of being the best trader.
7. **Mirror check:** 4 identical MPC agents should each win about 25%. If one seat wins much more, the seat-order effect should show up there.
8. **Prediction error:** predicted vs realized VP against N.

## 9. GUI (`catan.html`)

The board is drawn in SVG with resource colors, pip dots, ports, clickable vertices and edges, the robber, and four player colors. A side panel shows hands (open), VP, longest road, the dice log and a turn log. It has six tabs:

1. **Play:** you plus 3 AI players of your choice. Legal moves are highlighted, illegal clicks are rejected with a short reason, and you get trade offers to propose or accept, the discard choice and robber placement.
2. **Watch:** any 4 policies, with Step, Play/Pause and a speed slider.
3. **Inside the MPC:** for the selected agent, show the candidate plans ranked by value, the chosen plan, the predicted vs actual VP trajectories, nodes searched and the effective N. Add one auto-generated sentence explaining the choice.
4. **Trades:** the offers considered this turn with both ΔVs, which were accepted and why the others were refused (for example, "Refused: helps the leader, who is at 8 VP").
5. **Placement:** the heatmap from Section 7.
6. **Experiments:** a small sweep in a Web Worker (created from a Blob so the file stays self-contained), plus the full pre-run results inlined from `results.json`.

Shared settings: seed, player count, VP target, policy per seat, horizon N, dice model, opponent model, trading on/off, time budget. There must be a "new board" button and a "replay seed" button.

## 10. Build order (ship each phase working before starting the next)

1. Engine with full rules, ports, longest road, invariant checks and unit tests. Headless only at this stage.
2. Evaluator with term-by-term tests, baseline and greedy players, and the headless runner.
3. Solver (MPC, max^n, paranoid, dice models), the brute-force check and the hand-checkable scenarios from Section 5b. Do not move on until these pass.
4. Trading protocol with its tests, then the setup optimizer.
5. GUI on top of the verified core: board, Play, Watch, Inside the MPC (built on `explain`), Trades, Placement.
6. Experiments, `RESULTS.md`, `EXPLAINER.md`, Experiments tab.
7. Stretch: 5 to 6 players on the extension board.

## 11. Acceptance checks

- Unit tests pass: distance rule, road connectivity, production, robber blocking, discards, port rates, longest road, piece and bank limits, conservation of resources, and no negative hands across 10,000 random games.
- Every game terminates, and the same seed gives the same game in both Node and the browser.
- No policy ever takes an illegal action, and no trade ever executes without both ΔV > ε (assert in every experiment run).
- MPC at N = 1 moves within 2 s in the browser on a laptop.
- Results are reported honestly. If MPC does not beat the baseline significantly, say so and diagnose why rather than tuning on the reported seeds.
