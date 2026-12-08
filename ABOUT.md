# About: Catan as Model Predictive Control

ME C231A / EE C220B final project, Fall 2026: Ghasemfar, Brooks, Young, Sam, Varun.

A controller plays *Settlers of Catan* by solving a constrained finite-time optimal control problem (CFTOC) every turn. It applies only the first input, and solves again on the next turn once the dice have landed. That makes it receding horizon control (RHC), also called MPC. This page defines every piece of the problem in the course's notation. A printable version is `docs/about.pdf`, from `docs/about.tex`.

> Some options described here (the full cost menu, $N_u$ in the browser demo, the human-play page) are being implemented this week. `docs/CONCLUSIONS.md` lists what has been benchmarked so far.

---

## 1. Notation

| Symbol | Meaning |
|---|---|
| $t$ | game time: one step per player turn |
| $k$ | prediction step: one round (every player takes one turn) |
| $x(t)$ | measured state at time $t$ |
| $x_{t+k\|t}$ | state predicted at time $t$ for $k$ rounds ahead |
| $u_{t+k\|t}$ | our input (turn plan) at step $k$, computed at time $t$ |
| $w_{t+k\|t}$ | disturbance in round $k$: dice, robber, opponents' inputs |
| $N$ | prediction horizon (rounds) |
| $N_u$ | input horizon: we optimize $u$ only for $k < N_u$ |
| $\theta$ | board parameters (fixed, not state) |
| $i$ | our player; $j \neq i$ are the opponents; $n_P$ players |
| $g$ | dynamics, $q$ stage cost, $p$ terminal cost, $J$ cost |
| $\mathcal{X}, \mathcal{U}(x), \mathcal{X}_f$ | state constraints, input set, terminal set |

---

## 2. Board parameters $\theta$ (not state)

The board is shuffled once per game and never changes, so it parameterizes the dynamics instead of being part of the state:

$$
\theta = \big(M,\; R,\; m_2,\dots,m_{12},\; \pi\big),
$$

where

- $M \in \{0,1\}^{19\times 54}$: hex $h$ touches corner $v$.
- $R \in \{0,1\}^{5\times 19}$: hex $h$ produces resource $r$ (wood, brick, sheep, wheat, ore).
- $m_d \in \{0,1\}^{19}$: hexes numbered $d$.
- $\pi$: the 9 ports and the corners they serve.

---

## 3. State $x$

For each player $j = 1,\dots,n_P$:

$$
x = \big(\, r_1,\dots,r_{n_P},\; b_1,\dots,b_{n_P},\; e_1,\dots,e_{n_P},\; \rho \,\big)
$$

| Block | Domain | Meaning |
|---|---|---|
| $r_j$ | $\mathbb{R}^5_{\ge 0}$ | cards in hand (integers in play, decimals inside the prediction) |
| $b_j$ | $\{0,1,2\}^{54}$ | per corner: empty, settlement, city |
| $e_j$ | $\{0,1\}^{72}$ | roads |
| $\rho$ | $\{0,1\}^{19}$ | robber hex, one-hot |

Victory points are a function of the state, not extra state:

$$
\mathrm{VP}_j(x) = \mathbf{1}^\top b_j + 2\,\mathbb{1}\big[j \text{ holds Longest Road}\big].
$$

Size: $543$ numbers for 4 players, $281$ for 2.

---

## 4. Input $u$

One input is our whole turn plan after the roll:

$$
u = (\Delta e,\; \Delta b,\; \tau),
$$

- $\Delta e \in \{0,1\}^{72}$: new roads.
- $\Delta b \in \{0,1\}^{54}$: new settlements or city upgrades.
- $\tau \in \mathbb{Z}^5$: net bank and port trades.

$u = 0$ means "save cards". The build counts are $n(u) = (\#\text{roads}, \#\text{settlements}, \#\text{cities})$, and the cost matrix is

$$
C = \begin{bmatrix} 1 & 1 & 0 \\ 1 & 1 & 0 \\ 0 & 1 & 0 \\ 0 & 1 & 2 \\ 0 & 0 & 3 \end{bmatrix}
\quad
\begin{matrix} \text{wood} \\ \text{brick} \\ \text{sheep} \\ \text{wheat} \\ \text{ore} \end{matrix},
\qquad \text{columns: road, settlement, city.}
$$

---

## 5. Disturbance $w$

The disturbance is kept separate from the input. In each round it holds:

1. **The dice**: the sum $d \in \{2,\dots,12\}$, one-hot $\delta \in \{0,1\}^{11}$, with known distribution
   $$
   \mathbb{P}(d) = p_d,\qquad p = \tfrac{1}{36}\,[1\;2\;3\;4\;5\;6\;5\;4\;3\;2\;1].
   $$
2. **On a 7**: discards, the robber move and a random steal.
3. **The opponents' inputs** $u^j$, $j \neq i$: a *strategic* disturbance, modeled in Section 9.

---

## 6. Dynamics $x_{k+1} = g(x_k, u_k, w_k)$

$$
\begin{aligned}
r_j(k+1) &= r_j(k) \;+\; \sum_{d} \delta_k[d]\; R\,\operatorname{diag}\!\big(m_d \odot \neg\rho_k\big)\, M\, b_j(k) \;-\; C\, n(u^j_k) \;+\; \tau^j_k,\\
b_j(k+1) &= b_j(k) + \Delta b^j_k, \qquad e_j(k+1) = e_j(k) + \Delta e^j_k .
\end{aligned}
$$

Income is linear in your buildings $b_j$, but the coefficient depends on the dice $\delta_k$ and the robber $\rho_k$. Written as

$$
x_{k+1} = A(\delta_k, \rho_k)\, x_k + B\, u_k ,
$$

the block of $A$ that maps buildings to cards changes every roll and every robber move. The dynamics are not linear time-invariant.

**Certainty equivalence (expected dice).** Replacing $\delta_k$ by its mean $p$ gives every corner its average income per roll, with decimal cards:

$$
r_j(k+1) = r_j(k) + R\,\operatorname{diag}\!\big(\bar m \odot \neg\rho\big)\,M\,b_j(k) - C\,n(u^j_k),
\qquad \bar m = \sum_d p_d\, m_d .
$$

A 7 comes up one roll in six, so a hand over 7 cards loses, in expectation,

$$
r \leftarrow r\left(1 - \frac{1}{6}\,\frac{\lfloor \mathbf{1}^\top r / 2 \rfloor}{\mathbf{1}^\top r}\right)
\qquad \text{if } \mathbf{1}^\top r > 7 .
$$

---

## 7. Constraints

| Set | Constraint |
|---|---|
| $\mathcal{X}$ | $r_j \ge 0$; the bank holds at most 19 of each resource; at most 5 settlements, 4 cities, 15 roads per player; no two buildings on neighbouring corners; $b, e$ integer |
| $\mathcal{U}(x)$ | every build is affordable after its trades, $r_i - C\,n(u) + \tau \ge 0$; a new road touches our network; a new settlement touches our road; a city replaces our settlement |
| $\mathcal{X}_f$ | $\{x : \max_j \mathrm{VP}_j(x) \ge 10\}$: the game ends (absorbing) |

---

## 8. Cost

The course minimizes cost. Catan only rewards where you end up, so the stage cost is zero and all of the cost sits in the terminal cost:

$$
q(x, u) = 0, \qquad J = p\big(x_{t+N|t}\big).
$$

$p$ is built from a value $V_j(x)$ of the position to player $j$. There are two objectives:

$$
p_i(x) = -V_i(x) \quad \text{("just win")},
\qquad
p_i(x) = \max_{j \ne i} V_j(x) - V_i(x) \quad \text{("win and make others lose")}.
$$

and three terminal values:

$$
\begin{aligned}
V^{\mathrm{vp}}_j &= \mathrm{VP}_j + 100\,\mathbb{1}[\mathrm{VP}_j \ge 10] \\
V^{\mathrm{tail}}_j &= V^{\mathrm{vp}}_j + \alpha\,\mathrm{prod}_j + \beta\,\mathrm{spots}_j - \gamma\,\mathrm{over}_j + \kappa\,\mathrm{hand}_j + \eta\,\mathrm{reach}_j \\
V^{\mathrm{LR}}_j &= V^{\mathrm{tail}}_j + \lambda\,\mathrm{LR}_j
\end{aligned}
$$

| Term | Meaning | Weight |
|---|---|---|
| $\mathrm{prod}_j$ | expected cards per round from $b_j$ | $\alpha = 2$ |
| $\mathrm{spots}_j$ | open settlement spots within two roads | $\beta = 0.3$ |
| $\mathrm{over}_j$ | cards above 7 (the robber risk) | $\gamma = 0.2$ |
| $\mathrm{hand}_j$ | useful cards held, capped at what one build needs | $\kappa = 0.3$ |
| $\mathrm{reach}_j$ | income of the best reachable spot, halved per road still needed | $\eta = 1$ |
| $\mathrm{LR}_j$ | progress toward Longest Road: $2\max(0, 1 - s_j/3)$, $s_j$ = roads short | $\lambda = 1$ |

The 3 Dec cost is points only with the gap objective, $J_2$. In the MPC slides' words, $p$ "approximates the tail of the cost": a horizon of a few rounds rarely reaches 10 VP, so $V^{\mathrm{tail}}$ prices what the position is worth after the horizon. That gives six costs to compare:

|  | $V^{\mathrm{vp}}$ | $V^{\mathrm{tail}}$ | $V^{\mathrm{LR}}$ |
|---|---|---|---|
| just win | $J_1$ | $J_3$ | $J_5$ |
| win and make others lose | $J_2$ | $J_4$ | $J_6$ |

---

## 9. The CFTOC solved every turn

At time $t$, from the measured state $x(t)$:

$$
\begin{aligned}
J^\star\big(x(t)\big) \;=\; \min_{U_t}\quad & \mathbb{E}_{w}\Big[\, p\big(x_{t+N|t}\big) \Big] \\
\text{s.t.}\quad & x_{t+k+1|t} = g\big(x_{t+k|t},\, u_{t+k|t},\, w_{t+k|t}\big), && k = 0,\dots,N-1 \\
& u_{t+k|t} \in \mathcal{U}\big(x_{t+k|t}\big), && k = 0,\dots,N_u-1 \\
& u_{t+k|t} = \mu\big(x_{t+k|t}\big), && k = N_u,\dots,N-1 \\
& x_{t+k|t} \in \mathcal{X}, \quad x_{t|t} = x(t)
\end{aligned}
$$

with $U_t = [\,u_{t|t},\dots,u_{t+N_u-1|t}\,]$. Reaching $\mathcal{X}_f$ ends the prediction early.

**Opponents (the strategic part of $w$).** Two models:

- **max$^n$**: each opponent picks its own lowest-cost input one step ahead, $u^j = \arg\min_{u \in \mathcal{U}(x)} p_j\big(g(x,u)\big)$.
- **robust (minimax)**: each opponent picks the input that *raises our* cost the most, $u^j = \arg\max_{u} p_i\big(g(x,u)\big)$.

With 2 players and the gap objective the game is zero-sum, so the two models coincide.

**Expectation over the dice**, in three ways:

- *exact*: sum over all 11 sums with $p_d$ (only for $N \le 1$, since the tree grows as $11^{N n_P}$);
- *sampled*: the average over $K = 8$ sampled dice sequences, the same sequences for every candidate input (common random numbers);
- *certainty equivalence*: $w = \mathbb{E}[w]$ (Section 6).

**Backward recursion.** On the tree this is dynamic programming, as in the course's random-teleport maze:

$$
J^\star_k(x) = \min_{u \in \mathcal{U}(x)} \; \mathbb{E}_{w}\!\left[\, J^\star_{k+1}\big(g(x, u, w)\big) \right],
\qquad J^\star_N(x) = p(x).
$$

---

## 10. Receding horizon (MPC)

1. **Measure** the state $x(t)$ after the roll.
2. **Obtain** $U^\star_t\big(x(t)\big)$ by solving the CFTOC above.
3. **Apply** only the first input $u^\star_{t|t}$: our trades and builds this turn.
4. **Wait** for the next turn (the dice and the opponents act), then go back to step 1.

The control law $u(t) = f\big(x(t)\big) = u^\star_{t|t}$ is a feedback law, because the problem is solved again from every new measured state.

---

## 11. Approximations (and why)

| Exact problem | What we solve | Why |
|---|---|---|
| all of $\mathcal{U}(x)$ (often thousands of plans) | the best $M = 8$ plans by one-step cost | tree size $M^{N}$ |
| optimize all $N$ inputs | optimize $N_u = 2$, then the tail policy $\mu$ | the input horizon from the last lecture: long prediction, few decision variables |
| $\mathbb{E}$ over all dice | 8 samples, or certainty equivalence | $11^{N n_P}$ outcomes |
| true cost-to-go | $p = $ terminal value above | the game lasts about 20 rounds; $N \le 8$ |

`docs/CONCLUSIONS.md` has the benchmark results. Short version: $N = 1$ beats $N = 0$; going further adds little; the choice of $p$ matters most.

---

## 12. The opening

Before the dice start, each player places two settlements and two roads in a snake draft. The controller plans its picks with the same cost $p$, weighting production by $\alpha = 8$ (opening income pays for the whole game). It tries its 12 best-looking spots and lets each rival answer two picks deep (max$^n$), then fills the rest of the draft greedily. A random opening is also available.

---

## 13. Rules used

- 4 players by default (2 supported), 10 VP to win.
- Standard 19-hex board shuffled per seed, with no adjacent 6/8, and 9 ports.
- Robber with discards on a 7.
- Longest Road.
- No development cards, so no Largest Army.
- Bank and port trades. Player trades are optional: both sides must lower their own cost.
