// ===================================================================
// solver: the MPC. N-round lookahead over turn plans (inputs), dice
// (stochastic disturbance) and opponents' plans (strategic disturbance),
// solved by backward recursion over the tree; the first plan is executed.
//
//   J_k(x) = max_u E_d[ J_{k+1}( f(x, u, pi_opp(x), d) ) ],   J_N = W_i
//
// Values are vectors (one W per player) so that each mover can pick by its
// own component (max^n). In paranoid mode, opponents pick the plan that
// minimizes the root player's W instead.
// ===================================================================

const SOLVER_DEFAULT = {
  N: 1,
  dice: 'scenario',
  K: 16,
  M: 8,
  oppM: 6,
  oppModel: 'maxn',
  innerDepth: 0,
  truncate: true,
  mergeChance: true,
  params: EVAL_DEFAULT,
  timeBudgetMs: 0,
  seed: 0,
  checkConsistency: false
};

const SEARCH_ABORT = { aborted: true };

function solverConfig(overrides) {
  const cfg = {};
  for (const key in SOLVER_DEFAULT) {
    cfg[key] = SOLVER_DEFAULT[key];
  }
  if (overrides) {
    for (const key in overrides) {
      if (overrides[key] !== undefined) {
        cfg[key] = overrides[key];
      }
    }
  }
  return cfg;
}

function rootPlanOptions(cfg) {
  if (!cfg.truncate) {
    return { maxPlans: Infinity, spotsPerType: Infinity, maxBuilds: 4, towardTargets: true };
  }
  return { maxPlans: cfg.M, spotsPerType: 3, maxBuilds: 4, towardTargets: true };
}

function opponentPlanOptions(cfg) {
  if (!cfg.truncate) {
    return { maxPlans: Infinity, spotsPerType: Infinity, maxBuilds: 4, towardTargets: true };
  }
  return { maxPlans: cfg.oppM, spotsPerType: 2, maxBuilds: 3, towardTargets: true };
}

// ---------- scenario dice (common random numbers) ----------

function makeScenarios(cfg, s, root, length) {
  const rng = mulberry32(hashInts(cfg.seed, s.turn, root, 77));
  const scenarios = [];
  for (let k = 0; k < cfg.K; k++) {
    const dice = new Int8Array(length);
    const steal = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      dice[i] = rollDice(rng);
      steal[i] = rng();
    }
    scenarios.push({ dice: dice, steal: steal });
  }
  return scenarios;
}

// ---------- value objects ----------

function newContext(s, root, cfg, N) {
  return {
    cfg: cfg,
    root: root,
    N: N,
    nP: s.nP,
    params: cfg.params,
    nodes: 0,
    deadline: 0,
    scenario: null,
    trajLen: (N + 1) * s.nP,
    rootOpts: rootPlanOptions(cfg),
    oppOpts: opponentPlanOptions(cfg)
  };
}

function tick(ctx) {
  ctx.nodes += 1;
  if (ctx.deadline > 0 && (ctx.nodes & 127) === 0 && Date.now() > ctx.deadline) {
    throw SEARCH_ABORT;
  }
}

function leafValue(s, ctx, depth) {
  tick(ctx);
  const values = new Float64Array(s.nP);
  let rootTerms = null;
  for (let p = 0; p < s.nP; p++) {
    if (p === ctx.root) {
      rootTerms = valueTerms(s, p, ctx.params);
      values[p] = termsTotal(rootTerms);
    } else {
      values[p] = playerValue(s, p, ctx.params);
    }
  }
  const w = relativeFromValues(values);
  let rival = -Infinity;
  for (let j = 0; j < s.nP; j++) {
    if (j !== ctx.root && values[j] > rival) {
      rival = values[j];
    }
  }
  const terms = new Float64Array([rootTerms.vp, rootTerms.prod, rootTerms.spots, rootTerms.cards, rootTerms.hand, rootTerms.win, -rival]);
  const traj = new Float64Array(ctx.trajLen);
  for (let d = Math.max(depth, 0); d <= ctx.N; d++) {
    for (let p = 0; p < s.nP; p++) {
      traj[d * s.nP + p] = victoryPoints(s, p);
    }
  }
  return { w: w, terms: terms, traj: traj };
}

function weightedSum(items) {
  const first = items[0].value;
  const w = new Float64Array(first.w.length);
  const terms = new Float64Array(first.terms.length);
  const traj = new Float64Array(first.traj.length);
  for (const item of items) {
    const p = item.prob;
    const v = item.value;
    for (let i = 0; i < w.length; i++) {
      w[i] += p * v.w[i];
    }
    for (let i = 0; i < terms.length; i++) {
      terms[i] += p * v.terms[i];
    }
    for (let i = 0; i < traj.length; i++) {
      traj[i] += p * v.traj[i];
    }
  }
  return { w: w, terms: terms, traj: traj };
}

function withTrajSlot(value, s, depth, nP) {
  const traj = value.traj.slice();
  for (let p = 0; p < nP; p++) {
    traj[depth * nP + p] = victoryPoints(s, p);
  }
  return { w: value.w, terms: value.terms, traj: traj };
}

// ---------- chance: the dice (and the steal after a 7) ----------

function resolveSevenInTree(s, ctx, stealUniform, branchSteal) {
  for (let q = 0; q < s.nP; q++) {
    if (discardCount(s, q) > 0) {
      doDiscard(s, q, cheapDiscard(s, q));
    }
  }
  const roller = s.cur;
  let objective;
  if (roller !== ctx.root && ctx.cfg.oppModel === 'paranoid') {
    objective = function (st) { return -relativeValue(st, ctx.root, ctx.params); };
  }
  const choice = chooseRobberByValue(s, roller, ctx.params, objective);
  const victim = choice.victim;
  const outcomes = [];
  if (victim < 0) {
    doRobber(s, choice.hex, -1, -1);
    outcomes.push({ prob: 1, state: s });
    return outcomes;
  }
  const total = handTotal(s, victim);
  if (branchSteal) {
    for (let r = 0; r < NUM_RES; r++) {
      const count = Math.round(s.hand[victim * NUM_RES + r]);
      if (count <= 0) {
        continue;
      }
      const st = cloneState(s);
      doRobber(st, choice.hex, victim, r);
      outcomes.push({ prob: count / Math.round(total), state: st });
    }
    return outcomes;
  }
  let pick = Math.floor(stealUniform * Math.round(total));
  let stolen = -1;
  for (let r = 0; r < NUM_RES; r++) {
    const count = Math.round(s.hand[victim * NUM_RES + r]);
    if (pick < count) {
      stolen = r;
      break;
    }
    pick -= count;
  }
  doRobber(s, choice.hex, victim, stolen);
  outcomes.push({ prob: 1, state: s });
  return outcomes;
}

// Returns [{prob, state}] for the roll at the start of the current player's turn.
function rollOutcomes(s, ctx, rollIndex) {
  const model = ctx.cfg.dice;
  if (model === 'nominal') {
    const st = cloneState(s);
    produceExpected(st);
    st.rolled = true;
    st.lastRoll = 0;
    return [{ prob: 1, state: st }];
  }
  if (model === 'scenario') {
    const sum = ctx.scenario.dice[rollIndex];
    const st = cloneState(s);
    st.rolled = true;
    st.lastRoll = sum;
    if (sum === 7) {
      return resolveSevenInTree(st, ctx, ctx.scenario.steal[rollIndex], false);
    }
    produce(st, sum);
    return [{ prob: 1, state: st }];
  }
  // exact chance node: all 11 sums
  const outcomes = [];
  for (let sum = 2; sum <= 12; sum++) {
    const st = cloneState(s);
    st.rolled = true;
    st.lastRoll = sum;
    if (sum === 7) {
      const sevens = resolveSevenInTree(st, ctx, 0, true);
      for (const o of sevens) {
        outcomes.push({ prob: SUM_PROB[7] * o.prob, state: o.state });
      }
    } else {
      produce(st, sum);
      outcomes.push({ prob: SUM_PROB[sum], state: st });
    }
  }
  if (!ctx.cfg.mergeChance) {
    return outcomes;
  }
  const merged = new Map();
  const order = [];
  for (const o of outcomes) {
    const key = stateKey(o.state) + '#' + o.state.lastRoll;
    const keyNoRoll = stateKey(o.state);
    if (merged.has(keyNoRoll)) {
      merged.get(keyNoRoll).prob += o.prob;
    } else {
      const entry = { prob: o.prob, state: o.state, key: key };
      merged.set(keyNoRoll, entry);
      order.push(entry);
    }
  }
  return order;
}

// ---------- tree nodes ----------

function opponentChoice(s, ctx) {
  const mover = s.cur;
  let scoreFn;
  if (ctx.cfg.oppModel === 'paranoid') {
    scoreFn = function (st) { return -relativeValue(st, ctx.root, ctx.params); };
  } else if (ctx.cfg.innerDepth >= 1) {
    scoreFn = function (st) { return ownLookaheadValue(st, mover, ctx.params); };
  } else {
    scoreFn = function (st) { return relativeValue(st, mover, ctx.params); };
  }
  const plans = generatePlans(s, mover, ctx.oppOpts, ctx.params, scoreFn);
  if (ctx.cfg.checkConsistency) {
    let best = -Infinity;
    for (const plan of plans) {
      best = Math.max(best, scoreFn(plan.state));
    }
    if (scoreFn(plans[0].state) < best - 1e-9) {
      throw new Error('max^n consistency: opponent did not pick its best plan');
    }
  }
  return plans[0];
}

function afterTurn(s, ctx, depth, rollIndex) {
  if (s.phase === PHASE_OVER) {
    return leafValue(s, ctx, depth);
  }
  if (depth > ctx.N) {
    return leafValue(s, ctx, depth);
  }
  const st = cloneState(s);
  doEndTurn(st);
  if (st.phase === PHASE_OVER) {
    return leafValue(st, ctx, depth);
  }
  return turnStart(st, ctx, depth, rollIndex);
}

function turnStart(s, ctx, depth, rollIndex) {
  tick(ctx);
  const outcomes = rollOutcomes(s, ctx, rollIndex);
  const items = [];
  for (const o of outcomes) {
    let value;
    if (o.state.cur === ctx.root) {
      value = rootDecision(o.state, ctx, depth, rollIndex + 1);
    } else {
      value = opponentDecision(o.state, ctx, depth, rollIndex + 1);
    }
    items.push({ prob: o.prob, value: value });
  }
  if (items.length === 1) {
    return items[0].value;
  }
  return weightedSum(items);
}

function opponentDecision(s, ctx, depth, rollIndex) {
  tick(ctx);
  const plan = opponentChoice(s, ctx);
  return afterTurn(plan.state, ctx, depth, rollIndex);
}

function rootDecision(s, ctx, depth, rollIndex) {
  tick(ctx);
  const plans = generatePlans(s, ctx.root, ctx.rootOpts, ctx.params);
  if (depth >= ctx.N) {
    return leafValue(plans[0].state, ctx, depth);
  }
  let best = null;
  let bestPlan = null;
  for (const plan of plans) {
    const value = afterTurn(plan.state, ctx, depth + 1, rollIndex);
    if (best === null || value.w[ctx.root] > best.w[ctx.root] + 1e-12) {
      best = value;
      bestPlan = plan;
    }
  }
  return withTrajSlot(best, bestPlan.state, depth, ctx.nP);
}

// ---------- top level ----------

// Value of one candidate first plan, averaged over scenarios when needed.
function evaluateFirstPlan(plan, ctx, scenarios) {
  if (ctx.N === 0 || plan.state.phase === PHASE_OVER) {
    return leafValue(plan.state, ctx, 0);
  }
  if (ctx.cfg.dice !== 'scenario') {
    return withTrajSlot(afterTurn(plan.state, ctx, 1, 0), plan.state, 0, ctx.nP);
  }
  const items = [];
  for (const scenario of scenarios) {
    ctx.scenario = scenario;
    items.push({ prob: 1 / scenarios.length, value: afterTurn(plan.state, ctx, 1, 0) });
  }
  ctx.scenario = null;
  return withTrajSlot(weightedSum(items), plan.state, 0, ctx.nP);
}

function solveFixed(s, cfg, N, deadline) {
  const root = s.cur;
  if (cfg.dice === 'exact' && N > 1) {
    throw new Error('exact chance nodes are only supported for N <= 1');
  }
  const ctx = newContext(s, root, cfg, N);
  ctx.deadline = deadline || 0;
  const scenarios = cfg.dice === 'scenario' ? makeScenarios(cfg, s, root, 4 * s.nP * (N + 1)) : null;
  const plans = generatePlans(s, root, ctx.rootOpts, cfg.params);
  const candidates = [];
  for (const plan of plans) {
    const value = evaluateFirstPlan(plan, ctx, scenarios);
    candidates.push({ plan: plan, value: value, score: value.w[root] });
  }
  let bestIndex = 0;
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].score > candidates[bestIndex].score + 1e-12) {
      bestIndex = i;
    }
  }
  return {
    root: root,
    N: N,
    candidates: candidates,
    bestIndex: bestIndex,
    best: candidates[bestIndex],
    nodes: ctx.nodes
  };
}

// Fixed N when timeBudgetMs is 0; otherwise iterative deepening N = 0, 1, ...
// up to cfg.N within the budget. Reports the effective N reached.
function solve(s, cfgIn) {
  const cfg = solverConfig(cfgIn);
  const start = Date.now();
  if (!(cfg.timeBudgetMs > 0)) {
    const result = solveFixed(s, cfg, cfg.N, 0);
    result.effectiveN = cfg.N;
    result.timeMs = Date.now() - start;
    result.cfg = cfg;
    return result;
  }
  const deadline = start + cfg.timeBudgetMs;
  let last = null;
  let totalNodes = 0;
  const maxN = cfg.dice === 'exact' ? Math.min(cfg.N, 1) : cfg.N;
  for (let N = 0; N <= maxN; N++) {
    try {
      const result = solveFixed(s, cfg, N, N === 0 ? 0 : deadline);
      totalNodes += result.nodes;
      last = result;
      last.effectiveN = N;
    } catch (err) {
      if (err === SEARCH_ABORT) {
        break;
      }
      throw err;
    }
    if (Date.now() > deadline) {
      break;
    }
  }
  last.timeMs = Date.now() - start;
  last.totalNodes = totalNodes;
  last.cfg = cfg;
  return last;
}

// Expected W vector of a position, from `perspective`'s point of view, at the
// same horizon. The current mover may be another player in the middle of its
// turn (used to price trades for the responder).
function positionValue(s, perspective, cfgIn) {
  const cfg = solverConfig(cfgIn);
  if (s.cur === perspective && s.phase === PHASE_MAIN && s.rolled) {
    const result = solveFixed(s, cfg, cfg.N, 0);
    return result.best.value.w;
  }
  const N = cfg.N;
  const ctx = newContext(s, perspective, cfg, N);
  if (s.phase === PHASE_OVER) {
    return leafValue(s, ctx, 0).w;
  }
  const scenarios = cfg.dice === 'scenario' ? makeScenarios(cfg, s, perspective, 4 * s.nP * (N + 2)) : null;
  function fromMover() {
    const plan = opponentChoice(s, ctx);
    return afterTurn(plan.state, ctx, 1, 0);
  }
  if (cfg.dice !== 'scenario') {
    return fromMover().w;
  }
  const items = [];
  for (const scenario of scenarios) {
    ctx.scenario = scenario;
    items.push({ prob: 1 / scenarios.length, value: fromMover() });
  }
  return weightedSum(items).w;
}

// ---------- explanation of one decision ----------

const TERM_LABELS = { vp: 'VP', prod: 'production', spots: 'open spots', cards: 'cards over 7', hand: 'cards in hand', win: 'win bonus', rival: 'rival' };

function principalVariation(s, plan, cfg) {
  const root = s.cur;
  const nominal = solverConfig(cfg);
  nominal.dice = 'nominal';
  const line = [{ player: root, label: planLabel(s.board, plan), note: 'executed now' }];
  let st = plan.state;
  const N = cfg.N;
  let rootTurns = 0;
  for (let guard = 0; guard < 4 * (N + 1); guard++) {
    if (st.phase === PHASE_OVER || N === 0) {
      break;
    }
    st = cloneState(st);
    doEndTurn(st);
    if (st.phase === PHASE_OVER) {
      break;
    }
    produceExpected(st);
    st.rolled = true;
    if (st.cur === root) {
      rootTurns += 1;
      const remaining = N - rootTurns;
      const sub = solveFixed(st, nominal, Math.max(remaining, 0), 0);
      const chosen = sub.best.plan;
      line.push({ player: root, label: planLabel(st.board, chosen), note: 'own plan in ' + rootTurns + ' round' + (rootTurns > 1 ? 's' : '') });
      st = chosen.state;
      if (rootTurns >= N) {
        break;
      }
    } else {
      const ctx = newContext(st, root, nominal, N);
      const chosen = opponentChoice(st, ctx);
      line.push({ player: st.cur, label: planLabel(st.board, chosen), note: 'expected reply' });
      st = chosen.state;
    }
  }
  return line;
}

function explainResult(s, result) {
  const root = result.root;
  const sorted = result.candidates.slice().sort(function (a, b) { return b.score - a.score; });
  const candidates = sorted.map(function (c, i) {
    const terms = {};
    for (let k = 0; k < TERM_NAMES.length; k++) {
      terms[TERM_NAMES[k]] = c.value.terms[k];
    }
    const traj = [];
    for (let d = 0; d <= result.N; d++) {
      const row = [];
      for (let p = 0; p < s.nP; p++) {
        row.push(c.value.traj[d * s.nP + p]);
      }
      traj.push(row);
    }
    return {
      rank: i + 1,
      label: planLabel(s.board, c.plan),
      actions: c.plan.actions,
      value: c.score,
      terms: terms,
      predictedVP: traj,
      chosen: c === result.best
    };
  });
  let decisive = null;
  let sentence = '';
  const who = 'P' + (root + 1);
  if (candidates.length === 1) {
    sentence = who + ' had one feasible plan: ' + candidates[0].label + '.';
  } else {
    const a = candidates[0];
    const b = candidates[1];
    const diffs = {};
    let bestTerm = null;
    let worstTerm = null;
    for (const name of TERM_NAMES) {
      diffs[name] = a.terms[name] - b.terms[name];
      if (bestTerm === null || diffs[name] > diffs[bestTerm]) {
        bestTerm = name;
      }
      if (worstTerm === null || diffs[name] < diffs[worstTerm]) {
        worstTerm = name;
      }
    }
    const margin = a.value - b.value;
    decisive = { term: bestTerm, diff: diffs[bestTerm], diffs: diffs, margin: margin };
    sentence = who + ' chose "' + a.label + '". It beats "' + b.label + '" by ' + fmtSigned(margin) +
      ' in expected W; the deciding term is ' + TERM_LABELS[bestTerm] + ' (' + fmtSigned(diffs[bestTerm]) + ')';
    if (diffs[worstTerm] < -0.005) {
      sentence += ', partly offset by ' + TERM_LABELS[worstTerm] + ' (' + fmtSigned(diffs[worstTerm]) + ')';
    }
    sentence += '.';
  }
  return {
    player: root,
    turn: s.turn,
    horizon: result.N,
    effectiveN: result.effectiveN,
    nodes: result.totalNodes || result.nodes,
    timeMs: result.timeMs,
    candidates: candidates,
    decisive: decisive,
    sentence: sentence
  };
}

function fmtSigned(x) {
  const sign = x >= 0 ? '+' : '';
  return sign + x.toFixed(2);
}

function explain(s, cfgIn) {
  const result = solve(s, cfgIn);
  const info = explainResult(s, result);
  const cfg = solverConfig(cfgIn);
  cfg.N = result.N;
  info.pv = principalVariation(s, result.best.plan, cfg);
  info.config = {
    N: cfg.N, dice: cfg.dice, K: cfg.K, M: cfg.M, oppModel: cfg.oppModel,
    innerDepth: cfg.innerDepth, seed: cfg.seed, truncate: cfg.truncate
  };
  return info;
}
