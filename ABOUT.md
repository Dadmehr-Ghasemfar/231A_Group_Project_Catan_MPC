# How it works

We treat Catan as a control problem. Every turn the controller looks a few rounds ahead, picks the plan that leaves it best off, plays only that plan, and plans again next turn. That loop is model predictive control (MPC). Everything below is in `catan.js`.

- **Watch it play:** https://www.danielghasemfar.com/applets/catan_mpc.html
- **Play against it:** https://www.danielghasemfar.com/applets/catan_play.html
- **Code:** https://github.com/Dadmehr-Ghasemfar/231A_Group_Project_Catan_MPC

## The pieces

**Board (fixed, not state).** The hexes, numbers and ports are shuffled once and never change.

**State** $\bar{x}$: everything that does change. (Bars mark vectors.)

$$\bar{x} = (\bar{r}_1,\dots,\bar{r}_n,\; \bar{b}_1,\dots,\bar{b}_n,\; \bar{e}_1,\dots,\bar{e}_n,\; \rho)$$

- $\bar{r}_j \in \mathbb{R}^5$: player $j$'s cards (wood, brick, sheep, wheat, ore)
- $\bar{b}_j \in \{0,1,2\}^{54}$: nothing, a settlement or a city on each corner
- $\bar{e}_j \in \{0,1\}^{72}$: roads
- $\rho$: where the robber is

Points come straight from the state: $\mathrm{VP}_j = \mathbf{1}^\top \bar{b}_j + 2\cdot[\,j \text{ has Longest Road}\,]$.

**Input** $\bar{u}$: our whole turn. One plan is at most one trade (with the bank, or one card for one card with another player), then up to 3 builds, each with the bank trades that pay for it. Saving cards (doing nothing) is always a plan. There are far too many plans to list, so each turn we build them up one step at a time, keep the best 3 per kind of build at each step, and keep the 8 best plans overall. So $\bar{u}$ is one of at most 8 choices per turn.

**Disturbance** $\bar{w}$: what we don't control. The dice (random, with known odds) and the other players' moves.

We assume everyone's cards and buildings are visible (in a real game, cards in hand are hidden). That keeps the state fully known.

**Dynamics** $\bar{x}_{k+1} = g(\bar{x}_k, \bar{u}_k, \bar{w}_k)$: the rules of the game. For the cards,

$$\bar{r}_j^+ = \bar{r}_j + \underbrace{P(\bar{w},\rho)\, \bar{b}_j}_{\text{income from the roll}} - \underbrace{C\, n(\bar{u})}_{\text{what we spent}}$$

where $n(\bar{u})$ counts the roads, settlements and cities built and $C$ holds their prices. Income is linear in our buildings, but the matrix $P$ depends on the roll and on the robber, so it changes every turn.

**Constraints.** You can't spend cards you don't have, buildings can't be neighbours, roads must connect, and pieces are limited (15 roads, 5 settlements, 4 cities).

## The cost

We minimize, like in class. Catan only rewards where you end up, so there is no stage cost. The cost is all at the end of the horizon:

$$J = p(\bar{x}_N) = \max_{j \ne i} V_j(\bar{x}_N) \;-\; V_i(\bar{x}_N)$$

In words: the best rival's value minus ours. Negative means we're ahead.

$V$ is how good a position is. We compare four versions (the **Cost** menu on the pages):

| Cost | $V_j$ |
|---|---|
| Max point gap | $\mathrm{VP}_j$ |
| Points + position | $\mathrm{VP}_j + 2\cdot\text{production} + \text{room to expand} + 0.3\cdot\text{useful cards} - 0.2\cdot\text{cards over 7}$ |
| + Longest Road | the line above, plus up to 2 for being close to taking Longest Road |
| Just win | points + position, but $J = -V_i$ (ignore the rivals) |

Why the extra terms? Looking a few rounds ahead rarely reaches 10 points. With the max point gap alone, almost every plan ends on the same score and the controller can't tell a good spot from a bad one. The extra terms stand in for everything that happens after the horizon. In class this is the terminal cost approximating the tail.

## The problem we solve each turn

$$\min_{\bar{u}_0,\dots,\bar{u}_{N-1}} \; \mathbb{E}_{\bar{w}}\big[\,p(\bar{x}_N)\,\big] \quad \text{s.t.} \quad \bar{x}_{k+1} = g(\bar{x}_k,\bar{u}_k,\bar{w}_k),\;\; \bar{u}_k \in \mathcal{U}(\bar{x}_k)$$

One step $k$ is one round (everyone takes a turn). $N$ is the **Lookahead** setting.

How we actually solve it:

- **Our inputs.** We keep the 8 most promising plans each turn and try them all for our first two turns. After that we just assume we play our best one-turn plan.
- **Opponents.** How we predict them is a setting (Blue's *model* of the opponents): each plays its own best one-turn plan by the same cost (greedy, the default), plays by the scripted rules, or looks one round ahead itself (MPC, slow).
- **Dice.** We roll 8 random dice sequences, run every plan through the same 8, and average the cost (averaged dice rolls). The code can also use the expected-value dice roll (every hex pays its average each turn, cards as decimals). That is 10 times faster and just as good with 4 players, but about 10 points worse one-on-one, probably because it never rolls a 7, so the forecast never sees the robber or a discard.

Then we play the first plan only, and do it all again next turn with the real dice.

## The opening

Placing the first two settlements is its own small problem. The cost of a spot is simple: more pips, resources we don't have yet, and ports. We look ahead by assuming everyone after us grabs their best spot, then check what's left for our next pick.

## Trading

Trades are part of the input. A plan can start with a bank trade or with one card for one card with another player, and it is judged by the same lookahead and cost as every other plan. We only list a player trade that also looks good for the other player. When the plan is played, the other player decides for itself: an MPC player accepts only if its own lookahead says the trade lowers its cost. If it says no, we plan the turn again without player trades.

## What's left out

No development cards (so no Largest Army). Discards on a 7 are automatic.

## Team contacts

| Name | Email | GitHub |
|---|---|---|
| Dadmehr Ghasemfar | dadmehr_ghasemfar@berkeley.edu | [Dadmehr-Ghasemfar](https://github.com/Dadmehr-Ghasemfar) |
| Andrew Brooks | acbrooks523@gmail.com | [acbrooks523](https://github.com/acbrooks523) |
| Miles Young | miles.e.a.young@gmail.com | [mileseayoung](https://github.com/mileseayoung) |
