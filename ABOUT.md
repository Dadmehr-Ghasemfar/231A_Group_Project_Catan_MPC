# How it works

We treat Catan as a control problem. Every turn the controller looks a few rounds ahead, picks the plan that leaves it best off, plays only that plan, and plans again next turn. That loop is model predictive control (MPC). Everything below is in `catan.js`.

- **Watch it play:** https://www.danielghasemfar.com/applets/catan_mpc.html
- **Play against it:** https://www.danielghasemfar.com/applets/catan_play.html
- **Code:** https://github.com/Dadmehr-Ghasemfar/231A_Group_Project_Catan_MPC

## The pieces

**Board (fixed, not state).** The hexes, numbers and ports are shuffled once and never change.

**State** $x$: everything that does change.

$$x = (r_1,\dots,r_n,\; b_1,\dots,b_n,\; e_1,\dots,e_n,\; \rho)$$

- $r_j \in \mathbb{R}^5$: player $j$'s cards (wood, brick, sheep, wheat, ore)
- $b_j \in \{0,1,2\}^{54}$: nothing, a settlement or a city on each corner
- $e_j \in \{0,1\}^{72}$: roads
- $\rho$: where the robber is

Points come straight from the state: $\mathrm{VP}_j = \mathbf{1}^\top b_j + 2\cdot[\,j \text{ has Longest Road}\,]$.

**Input** $u$: our whole turn. A list of bank trades and builds, or nothing ("save cards").

**Disturbance** $w$: what we don't control. The dice (random, with known odds) and the other players' moves.

**Dynamics** $x_{k+1} = g(x_k, u_k, w_k)$: the rules of the game. For the cards,

$$r_j^+ = r_j + \underbrace{P(w,\rho)\, b_j}_{\text{income from the roll}} - \underbrace{C\, n(u)}_{\text{what we spent}}$$

where $n(u)$ counts the roads, settlements and cities built and $C$ holds their prices. Income is linear in our buildings, but the matrix $P$ depends on the roll and on the robber, so it changes every turn.

**Constraints.** You can't spend cards you don't have, buildings can't be neighbours, roads must connect, and pieces are limited (15 roads, 5 settlements, 4 cities).

## The cost

We minimize, like in class. Catan only rewards where you end up, so there is no stage cost. The cost is all at the end of the horizon:

$$J = p(x_N) = \max_{j \ne i} V_j(x_N) \;-\; V_i(x_N)$$

In words: the best rival's value minus ours. Negative means we're ahead.

$V$ is how good a position is. We compare four versions (the **Cost** menu on the pages):

| Cost | $V_j$ |
|---|---|
| Points only | $\mathrm{VP}_j$ |
| Points + position | $\mathrm{VP}_j + 2\cdot\text{production} + \text{room to expand} + 0.3\cdot\text{useful cards} - 0.2\cdot\text{cards over 7}$ |
| + Longest Road | the line above, plus up to 2 for being close to taking Longest Road |
| Just win | points + position, but $J = -V_i$ (ignore the rivals) |

Why the extra terms? Looking a few rounds ahead rarely reaches 10 points. With points only, almost every plan ends on the same score and the controller can't tell a good spot from a bad one. The extra terms stand in for everything that happens after the horizon. In class this is the terminal cost approximating the tail.

## The problem we solve each turn

$$\min_{u_0,\dots,u_{N-1}} \; \mathbb{E}_w\big[\,p(x_N)\,\big] \quad \text{s.t.} \quad x_{k+1} = g(x_k,u_k,w_k),\;\; u_k \in \mathcal{U}(x_k)$$

One step $k$ is one round (everyone takes a turn). $N$ is the **Lookahead** setting.

How we actually solve it:

- **Our inputs.** We keep the 8 most promising plans each turn and try them all for our first two turns. After that we just assume we play our best one-turn plan.
- **Opponents.** We assume each one plays its own best one-turn plan by the same cost.
- **Dice.** We sample 8 dice sequences, run every plan through the same 8, and average. (The code can also use the expected roll, with cards as decimals.)

Then we play the first plan only, and do it all again next turn with the real dice.

## The opening

Placing the first two settlements is its own small problem. The cost of a spot is simple: more pips, resources we don't have yet, and ports. We look ahead by assuming everyone after us grabs their best spot, then check what's left for our next pick.

## Trading

A player may offer one card for one card. It only offers if that lowers its own cost, and the other side only accepts if it helps them too.

## What's left out

No development cards (so no Largest Army). Discards on a 7 are automatic.
