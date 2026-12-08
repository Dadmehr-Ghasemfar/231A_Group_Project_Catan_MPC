// ===================================================================
// evaluator: per-player terminal value V_f(i) and relative value W_i
// ===================================================================

const EVAL_DEFAULT = {
  alpha: 2.0,
  beta: 0.3,
  gamma: 0.2,
  kappa: 0.3,
  eta: 1.0,
  winBonus: 100,
  terminal: 'full'
};

// Named terminal costs: 'full' = V_f plus the two cost-to-go extensions (default),
// 'spec' = V_f exactly as in the build plan, 'vp' = victory points only.
const EVAL_PRESETS = {
  full: {},
  spec: { kappa: 0, eta: 0 },
  vp: { terminal: 'vp', kappa: 0, eta: 0 }
};

function evalParams(overridesIn) {
  const params = {};
  for (const key in EVAL_DEFAULT) {
    params[key] = EVAL_DEFAULT[key];
  }
  let overrides = overridesIn;
  if (typeof overrides === 'string') {
    overrides = EVAL_PRESETS[overrides];
  } else if (overrides && overrides.preset) {
    const preset = EVAL_PRESETS[overrides.preset];
    for (const key in preset) {
      params[key] = preset[key];
    }
  }
  if (overrides) {
    for (const key in overrides) {
      if (key !== 'preset') {
        params[key] = overrides[key];
      }
    }
  }
  return params;
}

// Extension term (off when kappa = 0): value of useful cards in hand,
// sum_r u_r * min(hand_r, cap_r), cap = what a city or settlement can use.
const CARD_CAP = [1, 1, 1, 2, 3];

function handCardValue(s, p) {
  const units = cardUnitValues(s, p);
  let total = 0;
  for (let r = 0; r < NUM_RES; r++) {
    total += units[r] * Math.min(s.hand[p * NUM_RES + r], CARD_CAP[r]);
  }
  return total;
}

// Extension term (off when eta = 0): the production a settlement would add at the
// best open spot reachable with at most 2 new roads, halved per road still needed.
function bestReachableSpotValue(s, p) {
  if (s.settLeft[p] <= 0) {
    return 0;
  }
  const dist = new Int8Array(GEO.numVerts).fill(-1);
  const queue = [];
  for (let v = 0; v < GEO.numVerts; v++) {
    let onNetwork = s.vOwner[v] === p;
    if (!onNetwork && s.vOwner[v] === -1) {
      onNetwork = touchesOwnRoad(s, p, v);
    }
    if (onNetwork) {
      dist[v] = 0;
      queue.push(v);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const v = queue[head];
    head += 1;
    if (dist[v] >= 2 || (s.vOwner[v] !== -1 && s.vOwner[v] !== p)) {
      continue;
    }
    for (const e of GEO.vertEdges[v]) {
      if (s.eOwner[e] !== -1 && s.eOwner[e] !== p) {
        continue;
      }
      const a = GEO.edgeVerts[e][0];
      const w = a === v ? GEO.edgeVerts[e][1] : a;
      if (dist[w] === -1) {
        dist[w] = dist[v] + 1;
        queue.push(w);
      }
    }
  }
  const units = cardUnitValues(s, p);
  let best = 0;
  for (let v = 0; v < GEO.numVerts; v++) {
    if (dist[v] < 0 || !isSpotFree(s, v)) {
      continue;
    }
    let prod = 0;
    for (const h of GEO.vertHexes[v]) {
      const num = s.board.hexNum[h];
      if (num > 0 && h !== s.robber) {
        prod += SUM_PROB[num] * units[s.board.hexRes[h]];
      }
    }
    const value = prod * s.nP * Math.pow(0.5, dist[v]);
    if (value > best) {
      best = value;
    }
  }
  return best;
}

// Expected cards of each resource for player p from one dice roll.
function productionPerRoll(s, p) {
  const perRoll = [0, 0, 0, 0, 0];
  for (let v = 0; v < GEO.numVerts; v++) {
    if (s.vOwner[v] !== p) {
      continue;
    }
    const level = s.vLevel[v];
    for (const h of GEO.vertHexes[v]) {
      const num = s.board.hexNum[h];
      if (num === 0 || h === s.robber) {
        continue;
      }
      perRoll[s.board.hexRes[h]] += SUM_PROB[num] * level;
    }
  }
  return perRoll;
}

// Value of one card of each resource, counting ports:
// u_r = w_r + mean(w) * (1/rate_r - 1/4). The bank rate 4 adds nothing.
function cardUnitValues(s, p) {
  const rates = bankRates(s, p);
  const weights = s.board.resWeight;
  const units = [];
  for (let r = 0; r < NUM_RES; r++) {
    units.push(weights[r] + 1.0 * (1 / rates[r] - 1 / 4));
  }
  return units;
}

function weightedProductionPerRound(s, p) {
  const perRoll = productionPerRoll(s, p);
  const units = cardUnitValues(s, p);
  let total = 0;
  for (let r = 0; r < NUM_RES; r++) {
    total += perRoll[r] * units[r];
  }
  return total * s.nP;
}

// Open legal settlement spots reachable with at most 2 new roads.
function openSpotsWithinTwoRoads(s, p) {
  const dist = new Int8Array(GEO.numVerts).fill(-1);
  const queue = [];
  for (let v = 0; v < GEO.numVerts; v++) {
    let onNetwork = s.vOwner[v] === p;
    if (!onNetwork && s.vOwner[v] === -1) {
      onNetwork = touchesOwnRoad(s, p, v);
    }
    if (onNetwork) {
      dist[v] = 0;
      queue.push(v);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const v = queue[head];
    head += 1;
    if (dist[v] >= 2) {
      continue;
    }
    if (s.vOwner[v] !== -1 && s.vOwner[v] !== p) {
      continue;
    }
    for (const e of GEO.vertEdges[v]) {
      if (s.eOwner[e] !== -1 && s.eOwner[e] !== p) {
        continue;
      }
      const a = GEO.edgeVerts[e][0];
      const w = a === v ? GEO.edgeVerts[e][1] : a;
      if (dist[w] === -1) {
        dist[w] = dist[v] + 1;
        queue.push(w);
      }
    }
  }
  let count = 0;
  for (let v = 0; v < GEO.numVerts; v++) {
    if (dist[v] >= 0 && isSpotFree(s, v)) {
      count += 1;
    }
  }
  return count;
}

function cardsAboveLimit(s, p) {
  const total = handTotal(s, p);
  return total > DISCARD_LIMIT ? total - DISCARD_LIMIT : 0;
}

function hasWon(s, p) {
  return victoryPoints(s, p) >= s.vpTarget;
}

// The individual terms of V_f(p), already multiplied by their weights.
function valueTerms(s, p, params) {
  const prm = params || EVAL_DEFAULT;
  const vp = victoryPoints(s, p);
  const win = hasWon(s, p) ? prm.winBonus : 0;
  if (prm.terminal === 'vp') {
    return { vp: vp, prod: 0, spots: 0, cards: 0, hand: 0, win: win };
  }
  return {
    vp: vp,
    prod: prm.alpha * weightedProductionPerRound(s, p),
    spots: prm.beta * openSpotsWithinTwoRoads(s, p),
    cards: -prm.gamma * cardsAboveLimit(s, p),
    hand: (prm.kappa > 0 ? prm.kappa * handCardValue(s, p) : 0) + (prm.eta > 0 ? prm.eta * bestReachableSpotValue(s, p) : 0),
    win: win
  };
}

function termsTotal(t) {
  return t.vp + t.prod + t.spots + t.cards + t.hand + t.win;
}

function playerValue(s, p, params) {
  return termsTotal(valueTerms(s, p, params));
}

function allPlayerValues(s, params) {
  const values = new Float64Array(s.nP);
  for (let p = 0; p < s.nP; p++) {
    values[p] = playerValue(s, p, params);
  }
  return values;
}

// W_i = V_f(i) - max_{j != i} V_f(j), for every player at once.
function relativeFromValues(values) {
  const n = values.length;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let best = -Infinity;
    for (let j = 0; j < n; j++) {
      if (j !== i && values[j] > best) {
        best = values[j];
      }
    }
    w[i] = values[i] - best;
  }
  return w;
}

function relativeValues(s, params) {
  return relativeFromValues(allPlayerValues(s, params));
}

function relativeValue(s, p, params) {
  return relativeValues(s, params)[p];
}

// Term breakdown of W_p: own terms plus the rival term -max_j V_f(j).
function relativeTerms(s, p, params) {
  const own = valueTerms(s, p, params);
  let rival = -Infinity;
  let rivalPlayer = -1;
  for (let j = 0; j < s.nP; j++) {
    if (j === p) {
      continue;
    }
    const value = playerValue(s, j, params);
    if (value > rival) {
      rival = value;
      rivalPlayer = j;
    }
  }
  return { vp: own.vp, prod: own.prod, spots: own.spots, cards: own.cards, hand: own.hand, win: own.win, rival: -rival, rivalPlayer: rivalPlayer };
}

const TERM_NAMES = ['vp', 'prod', 'spots', 'cards', 'hand', 'win', 'rival'];

// ===================================================================
// input set: turn plans (bank/port trades + builds), funded deterministically
// ===================================================================

// Bank or port trades that cover the deficit for `cost`, or null if impossible.
// Rule: repeatedly give the resource with the largest surplus left after paying its rate
// (ties: better rate, then lower index), and receive the first missing resource.
function fundingTrades(s, p, cost, rates) {
  const hand = [];
  for (let r = 0; r < NUM_RES; r++) {
    hand.push(s.hand[p * NUM_RES + r]);
  }
  const bank = Array.from(s.bank);
  const trades = [];
  for (let guard = 0; guard < 10; guard++) {
    let missing = -1;
    for (let r = 0; r < NUM_RES; r++) {
      if (hand[r] < cost[r] - 1e-9) {
        missing = r;
        break;
      }
    }
    if (missing < 0) {
      return trades;
    }
    if (bank[missing] < 1 - 1e-9) {
      return null;
    }
    let bestGive = -1;
    let bestLeft = -Infinity;
    for (let r = 0; r < NUM_RES; r++) {
      if (r === missing) {
        continue;
      }
      const surplus = hand[r] - cost[r];
      if (surplus < rates[r] - 1e-9) {
        continue;
      }
      const left = surplus - rates[r];
      const better = left > bestLeft + 1e-9 || (Math.abs(left - bestLeft) <= 1e-9 && rates[r] < rates[bestGive]);
      if (better) {
        bestLeft = left;
        bestGive = r;
      }
    }
    if (bestGive < 0) {
      return null;
    }
    hand[bestGive] -= rates[bestGive];
    bank[bestGive] += rates[bestGive];
    hand[missing] += 1;
    bank[missing] -= 1;
    trades.push({ type: 'bank', give: bestGive, get: missing, rate: rates[bestGive] });
  }
  return null;
}

// Trades that move the hand toward a target build without completing it.
// Same give rule as fundingTrades; stops when no further trade is possible.
function tradesTowardTarget(s, p, cost, rates) {
  const hand = [];
  for (let r = 0; r < NUM_RES; r++) {
    hand.push(s.hand[p * NUM_RES + r]);
  }
  const bank = Array.from(s.bank);
  const trades = [];
  for (let guard = 0; guard < 6; guard++) {
    let missing = -1;
    for (let r = 0; r < NUM_RES; r++) {
      if (hand[r] < cost[r] - 1e-9 && bank[r] >= 1 - 1e-9) {
        missing = r;
        break;
      }
    }
    if (missing < 0) {
      break;
    }
    let bestGive = -1;
    let bestLeft = -Infinity;
    for (let r = 0; r < NUM_RES; r++) {
      if (r === missing) {
        continue;
      }
      const surplus = hand[r] - cost[r];
      if (surplus < rates[r] - 1e-9) {
        continue;
      }
      const left = surplus - rates[r];
      if (left > bestLeft + 1e-9) {
        bestLeft = left;
        bestGive = r;
      }
    }
    if (bestGive < 0) {
      break;
    }
    hand[bestGive] -= rates[bestGive];
    bank[bestGive] += rates[bestGive];
    hand[missing] += 1;
    bank[missing] -= 1;
    trades.push({ type: 'bank', give: bestGive, get: missing, rate: rates[bestGive] });
  }
  return trades;
}

function applyTradeList(s, p, trades) {
  for (const t of trades) {
    doBankTrade(s, p, t.give, t.get, t.rate);
  }
}

// Every legal build reachable now (with funding trades), as {kind, at, trades}.
function buildOptions(s, p) {
  const options = [];
  const rates = bankRates(s, p);
  if (s.cityLeft[p] > 0) {
    const spots = legalCitySpots(s, p);
    if (spots.length > 0) {
      const trades = fundingTrades(s, p, COST.city, rates);
      if (trades) {
        for (const v of spots) {
          options.push({ kind: 'city', at: v, trades: trades });
        }
      }
    }
  }
  if (s.settLeft[p] > 0) {
    const spots = legalSettlementSpots(s, p);
    if (spots.length > 0) {
      const trades = fundingTrades(s, p, COST.settlement, rates);
      if (trades) {
        for (const v of spots) {
          options.push({ kind: 'settlement', at: v, trades: trades });
        }
      }
    }
  }
  if (s.roadsLeft[p] > 0) {
    const spots = legalRoadSpots(s, p);
    if (spots.length > 0) {
      const trades = fundingTrades(s, p, COST.road, rates);
      if (trades) {
        for (const e of spots) {
          options.push({ kind: 'road', at: e, trades: trades });
        }
      }
    }
  }
  return options;
}

function applyBuildOption(s, p, option) {
  applyTradeList(s, p, option.trades);
  doBuild(s, option.kind, option.at);
}

function optionActions(option) {
  const actions = [];
  for (const t of option.trades) {
    actions.push({ type: 'bank', give: t.give, get: t.get });
  }
  actions.push({ type: 'build', kind: option.kind, at: option.at });
  return actions;
}

const PLAN_DEFAULT = {
  maxPlans: 8,
  spotsPerType: 3,
  maxBuilds: 4,
  towardTargets: true
};

// Generates the input set U(x) for player p (who must be the active player).
// opts.maxPlans = Infinity and opts.spotsPerType = Infinity gives the full, untruncated set.
// scoreFn(state) ranks plans (default: W_p one step ahead).
function generatePlans(s, p, opts, params, scoreFn) {
  const o = opts || PLAN_DEFAULT;
  const score = scoreFn || function (st) { return relativeValue(st, p, params); };
  const seen = new Map();
  const savePlan = { actions: [], state: s, kind: 'save', score: score(s) };
  seen.set(stateKey(s), savePlan);
  const results = [savePlan];
  const towardPlans = [];
  if (o.towardTargets) {
    const rates = bankRates(s, p);
    for (const target of ['city', 'settlement']) {
      if (hasResources(s, p, COST[target])) {
        continue;
      }
      const trades = tradesTowardTarget(s, p, COST[target], rates);
      if (trades.length === 0) {
        continue;
      }
      const st = cloneState(s);
      applyTradeList(st, p, trades);
      const key = stateKey(st);
      if (seen.has(key)) {
        continue;
      }
      const actions = trades.map(function (t) { return { type: 'bank', give: t.give, get: t.get }; });
      const plan = { actions: actions, state: st, kind: 'toward-' + target, score: score(st) };
      seen.set(key, plan);
      towardPlans.push(plan);
    }
  }
  let frontier = [savePlan];
  for (let depth = 1; depth <= o.maxBuilds; depth++) {
    const next = [];
    for (const node of frontier) {
      if (node.state.phase === PHASE_OVER) {
        continue;
      }
      const options = buildOptions(node.state, p);
      const byType = { city: [], settlement: [], road: [] };
      for (const option of options) {
        const st = cloneState(node.state);
        applyBuildOption(st, p, option);
        byType[option.kind].push({ option: option, state: st, score: score(st) });
      }
      for (const kind of ['city', 'settlement', 'road']) {
        const list = byType[kind];
        list.sort(function (a, b) { return b.score - a.score; });
        const limit = Math.min(list.length, o.spotsPerType);
        for (let i = 0; i < limit; i++) {
          const item = list[i];
          const key = stateKey(item.state);
          if (seen.has(key)) {
            continue;
          }
          const plan = {
            actions: node.actions.concat(optionActions(item.option)),
            state: item.state,
            kind: 'build',
            score: item.score
          };
          seen.set(key, plan);
          next.push(plan);
          results.push(plan);
        }
      }
    }
    next.sort(function (a, b) { return b.score - a.score; });
    frontier = next.length > o.maxPlans ? next.slice(0, o.maxPlans) : next;
    if (frontier.length === 0) {
      break;
    }
  }
  // keep "save" and the trade-toward plans, then the best build plans up to maxPlans
  const builds = results.slice(1);
  builds.sort(function (a, b) { return b.score - a.score; });
  const kept = [savePlan];
  for (const plan of towardPlans) {
    if (kept.length < o.maxPlans) {
      kept.push(plan);
    }
  }
  for (const plan of builds) {
    if (kept.length >= o.maxPlans) {
      break;
    }
    kept.push(plan);
  }
  kept.sort(function (a, b) { return b.score - a.score; });
  return kept;
}

// ---------- readable labels ----------

function vertexLabel(board, v) {
  const parts = [];
  for (const h of GEO.vertHexes[v]) {
    const r = board.hexRes[h];
    if (r === DESERT) {
      parts.push('desert');
    } else {
      parts.push(RESOURCES[r] + ' ' + board.hexNum[h]);
    }
  }
  const port = board.portOfVertex[v];
  if (port === PORT_GENERIC) {
    parts.push('3:1 port');
  } else if (port >= 0) {
    parts.push('2:1 ' + RESOURCES[port] + ' port');
  }
  return parts.join(', ');
}

function edgeLabel(board, e) {
  const a = GEO.edgeVerts[e][0];
  const b = GEO.edgeVerts[e][1];
  return 'v' + a + '-v' + b;
}

function actionLabel(board, a, rate) {
  if (a.type === 'bank') {
    const r = rate || '';
    return 'trade ' + r + ' ' + RESOURCES[a.give] + ' to bank for 1 ' + RESOURCES[a.get];
  }
  if (a.type === 'build') {
    if (a.kind === 'road') {
      return 'road on ' + edgeLabel(board, a.at);
    }
    return a.kind + ' at v' + a.at + ' (' + vertexLabel(board, a.at) + ')';
  }
  if (a.type === 'trade') {
    return 'trade with P' + (a.to + 1) + ': give ' + cardsLabel(a.give) + ', get ' + cardsLabel(a.get);
  }
  return a.type;
}

function cardsLabel(cards) {
  const parts = [];
  for (let r = 0; r < NUM_RES; r++) {
    if (cards[r] > 0) {
      parts.push(cards[r] + ' ' + RESOURCES[r]);
    }
  }
  return parts.length > 0 ? parts.join(' + ') : 'nothing';
}

function planLabel(board, plan) {
  if (plan.actions.length === 0) {
    return 'save (no trades, no builds)';
  }
  const parts = [];
  let i = 0;
  while (i < plan.actions.length) {
    const a = plan.actions[i];
    if (a.type === 'bank') {
      let count = 0;
      let j = i;
      const groupGive = [0, 0, 0, 0, 0];
      const groupGet = [0, 0, 0, 0, 0];
      while (j < plan.actions.length && plan.actions[j].type === 'bank') {
        groupGive[plan.actions[j].give] += 1;
        groupGet[plan.actions[j].get] += 1;
        count += 1;
        j += 1;
      }
      parts.push('bank/port trade (' + count + 'x: ' + cardsLabelTrades(groupGive) + ' -> ' + cardsLabel(groupGet) + ')');
      i = j;
    } else {
      parts.push(actionLabel(board, a));
      i += 1;
    }
  }
  return parts.join('; ');
}

function cardsLabelTrades(giveCounts) {
  const parts = [];
  for (let r = 0; r < NUM_RES; r++) {
    if (giveCounts[r] > 0) {
      parts.push(RESOURCES[r]);
    }
  }
  return 'give ' + parts.join('+');
}

// ===================================================================
// discards, robber, card value
// ===================================================================

// Cheap discard rule (baseline players and inside the search tree):
// drop one card at a time from the type with the largest count above
// what a city-or-settlement needs [wood 1, brick 1, sheep 1, wheat 2, ore 3].
const KEEP_NEED = [1, 1, 1, 2, 3];

function cheapDiscard(s, p) {
  const k = discardCount(s, p);
  const hand = handOf(s, p);
  const cards = [0, 0, 0, 0, 0];
  for (let i = 0; i < k; i++) {
    let best = -1;
    let bestExcess = -Infinity;
    for (let r = 0; r < NUM_RES; r++) {
      if (hand[r] < 1 - 1e-9) {
        continue;
      }
      const excess = hand[r] - KEEP_NEED[r];
      const better = excess > bestExcess || (excess === bestExcess && s.board.resWeight[r] < s.board.resWeight[best]);
      if (better) {
        bestExcess = excess;
        best = r;
      }
    }
    hand[best] -= 1;
    cards[best] += 1;
  }
  return cards;
}

// Certainty-equivalent one-round lookahead for one player, others frozen:
// add p's expected income for one round, then take p's best plan by W_p.
// Used to value cards in hand (discards, trade screening).
const SMALL_PLAN_OPTS = { maxPlans: 4, spotsPerType: 2, maxBuilds: 2, towardTargets: false };

function ownLookaheadValue(s, p, params) {
  const st = cloneState(s);
  for (let k = 0; k < st.nP; k++) {
    produceExpected(st, p);
  }
  st.cur = p;
  st.rolled = true;
  if (st.phase === PHASE_OVER) {
    return relativeValue(st, p, params);
  }
  const plans = generatePlans(st, p, SMALL_PLAN_OPTS, params);
  return plans[0].score;
}

function enumerateDiscards(hand, k) {
  const results = [];
  const current = [0, 0, 0, 0, 0];
  function rec(r, left) {
    if (r === NUM_RES) {
      if (left === 0) {
        results.push(current.slice());
      }
      return;
    }
    const maxTake = Math.min(left, Math.round(hand[r]));
    for (let take = 0; take <= maxTake; take++) {
      current[r] = take;
      rec(r + 1, left - take);
    }
    current[r] = 0;
  }
  rec(0, k);
  return results;
}

// MPC discard: choose the discard set that keeps the most one-round lookahead value.
function lookaheadDiscard(s, p, params) {
  const k = discardCount(s, p);
  const hand = handOf(s, p);
  const options = enumerateDiscards(hand, k);
  let best = null;
  let bestValue = -Infinity;
  for (const cards of options) {
    const st = cloneState(s);
    doDiscard(st, p, cards);
    const value = ownLookaheadValue(st, p, params);
    if (value > bestValue + 1e-9) {
      bestValue = value;
      best = cards;
    }
  }
  return best;
}

// Robber choice for the roller: the hex (and victim) that maximizes the roller's
// objective after the move. Victim: the strongest player (by V_f) on that hex.
function chooseRobberByValue(s, roller, params, objective) {
  const obj = objective || function (st) { return relativeValue(st, roller, params); };
  let bestHex = -1;
  let bestScore = -Infinity;
  for (let h = 0; h < GEO.numHexes; h++) {
    if (h === s.robber) {
      continue;
    }
    const st = cloneState(s);
    st.robber = h;
    const value = obj(st);
    if (value > bestScore + 1e-9) {
      bestScore = value;
      bestHex = h;
    }
  }
  const victims = robberVictims(s, bestHex, roller);
  let victim = -1;
  let victimValue = -Infinity;
  for (const q of victims) {
    const value = playerValue(s, q, params);
    if (value > victimValue + 1e-9) {
      victimValue = value;
      victim = q;
    }
  }
  return { hex: bestHex, victim: victim };
}
