// Brute-force check of the solver (Section 5b).
// An independent, naive expectimax over every plan (no top-M truncation), every dice
// sum (no merging of equal outcomes) and every steal outcome, with the same max^n
// opponent model (one-step best plan by own W). It must match the solver run with
// truncation off and exact chance nodes, on every sampled state. Then it measures
// how often the truncated solver (top M plans) picks a different plan.
//
// Usage: node tests/bruteforce.js [numStates=200] [numPlayers=3] [N=1]
const C = require('../catan_core.js');

const numStates = parseInt(process.argv[2] || '200', 10);
const numPlayers = parseInt(process.argv[3] || '3', 10);
const horizon = parseInt(process.argv[4] || '1', 10);
const PARAMS = C.evalParams({ kappa: 0.3, eta: 1.0 });
const FULL = { maxPlans: Infinity, spotsPerType: Infinity, maxBuilds: 4, towardTargets: true };

function wVector(s) {
  return C.relativeValues(s, PARAMS);
}

function bestByOwnValue(s, player) {
  const plans = C.generatePlans(s, player, FULL, PARAMS);
  let best = null;
  let bestScore = -Infinity;
  for (const plan of plans) {
    const score = C.relativeValue(plan.state, player, PARAMS);
    if (score > bestScore + 1e-12) {
      bestScore = score;
      best = plan;
    }
  }
  return best;
}

function sevenOutcomes(s) {
  for (let q = 0; q < s.nP; q++) {
    if (C.discardCount(s, q) > 0) {
      C.doDiscard(s, q, C.cheapDiscard(s, q));
    }
  }
  const choice = C.chooseRobberByValue(s, s.cur, PARAMS);
  if (choice.victim < 0) {
    C.doRobber(s, choice.hex, -1, -1);
    return [{ prob: 1, state: s }];
  }
  const total = Math.round(C.handTotal(s, choice.victim));
  const list = [];
  for (let r = 0; r < 5; r++) {
    const count = Math.round(s.hand[choice.victim * 5 + r]);
    if (count > 0) {
      const st = C.cloneState(s);
      C.doRobber(st, choice.hex, choice.victim, r);
      list.push({ prob: count / total, state: st });
    }
  }
  return list;
}

// expected W vector from the start of the current player's turn (before the roll)
function bfTurnStart(s, root, rootDecisionsLeft) {
  const result = new Float64Array(s.nP);
  for (let sum = 2; sum <= 12; sum++) {
    const st = C.cloneState(s);
    st.rolled = true;
    let outcomes;
    if (sum === 7) {
      outcomes = sevenOutcomes(st).map(function (o) { return { prob: C.SUM_PROB[7] * o.prob, state: o.state }; });
    } else {
      C.produce(st, sum);
      outcomes = [{ prob: C.SUM_PROB[sum], state: st }];
    }
    for (const o of outcomes) {
      const value = bfDecision(o.state, root, rootDecisionsLeft);
      for (let i = 0; i < s.nP; i++) {
        result[i] += o.prob * value[i];
      }
    }
  }
  return result;
}

function bfDecision(s, root, rootDecisionsLeft) {
  if (s.cur === root) {
    if (rootDecisionsLeft <= 1) {
      return wVector(bestByOwnValue(s, root).state);
    }
    const plans = C.generatePlans(s, root, FULL, PARAMS);
    let best = null;
    for (const plan of plans) {
      const value = bfAfter(plan.state, root, rootDecisionsLeft - 1);
      if (best === null || value[root] > best[root] + 1e-12) {
        best = value;
      }
    }
    return best;
  }
  const plan = bestByOwnValue(s, s.cur);
  return bfAfter(plan.state, root, rootDecisionsLeft);
}

function bfAfter(s, root, rootDecisionsLeft) {
  if (s.phase === C.PHASE_OVER) {
    return wVector(s);
  }
  const st = C.cloneState(s);
  C.doEndTurn(st);
  if (st.phase === C.PHASE_OVER) {
    return wVector(st);
  }
  return bfTurnStart(st, root, rootDecisionsLeft);
}

function bruteForce(s, N) {
  const root = s.cur;
  const plans = C.generatePlans(s, root, FULL, PARAMS);
  let bestPlan = null;
  let bestValue = null;
  const values = [];
  for (const plan of plans) {
    const value = N === 0 ? wVector(plan.state) : bfAfter(plan.state, root, N);
    values.push({ plan: plan, value: value[root] });
    if (bestValue === null || value[root] > bestValue[root] + 1e-12) {
      bestValue = value;
      bestPlan = plan;
    }
  }
  return { plan: bestPlan, value: bestValue[root], values: values };
}

function sampleStates(count) {
  const states = [];
  let seed = 50000;
  while (states.length < count) {
    seed += 1;
    const policies = [];
    for (let p = 0; p < numPlayers; p++) {
      policies.push(C.makeBaselinePolicy());
    }
    const game = C.createGame({ seed: seed, nP: numPlayers, policies: policies, trading: false });
    const stopTurn = 4 + (seed * 7) % 60;
    while (game.state.phase !== C.PHASE_OVER && !(game.state.phase === C.PHASE_MAIN && game.state.turn >= stopTurn)) {
      C.stepGame(game);
    }
    if (game.state.phase !== C.PHASE_MAIN) {
      continue;
    }
    const s = C.cloneState(game.state);
    const sum = C.rollDice(game.diceRng);
    if (sum === 7) {
      continue;
    }
    C.doAction(s, { type: 'rollResult', sum: sum }, false);
    const plans = C.generatePlans(s, s.cur, FULL, PARAMS);
    if (plans.length > 14) {
      continue;
    }
    states.push(s);
  }
  return states;
}

const states = sampleStates(numStates);
let exactMatches = 0;
let truncMatches = 0;
let truncLoss = 0;
let maxDiff = 0;
let planCounts = 0;
const start = Date.now();
for (let i = 0; i < states.length; i++) {
  const s = states[i];
  const bf = bruteForce(s, horizon);
  const full = C.solve(s, { N: horizon, dice: 'exact', truncate: false, params: PARAMS, checkConsistency: true });
  const diff = Math.abs(full.best.score - bf.value);
  maxDiff = Math.max(maxDiff, diff);
  const samePlan = C.stateKey(full.best.plan.state) === C.stateKey(bf.plan.state);
  if (samePlan && diff < 1e-9) {
    exactMatches += 1;
  } else {
    console.log('MISMATCH state ' + i + ': solver ' + full.best.score + ' brute ' + bf.value + ' samePlan ' + samePlan);
  }
  const trunc = C.solve(s, { N: horizon, dice: 'exact', truncate: true, params: PARAMS });
  const truncKey = C.stateKey(trunc.best.plan.state);
  if (truncKey === C.stateKey(bf.plan.state)) {
    truncMatches += 1;
  } else {
    for (const item of bf.values) {
      if (C.stateKey(item.plan.state) === truncKey) {
        truncLoss += bf.value - item.value;
      }
    }
  }
  planCounts += bf.values.length;
  if ((i + 1) % 20 === 0) {
    console.log('  ' + (i + 1) + ' states, ' + ((Date.now() - start) / 1000).toFixed(0) + ' s');
  }
}
const summary = {
  states: states.length,
  players: numPlayers,
  N: horizon,
  meanPlansPerState: planCounts / states.length,
  exactMatches: exactMatches,
  maxValueDifference: maxDiff,
  truncatedAgreement: truncMatches / states.length,
  meanValueLostToTruncation: truncLoss / states.length
};
console.log(JSON.stringify(summary, null, 2));
require('fs').mkdirSync(__dirname + '/../logs', { recursive: true });
require('fs').writeFileSync(__dirname + '/../logs/bruteforce_' + numPlayers + 'p_N' + horizon + '.json', JSON.stringify(summary, null, 2));
if (exactMatches !== states.length) {
  process.exitCode = 1;
}
