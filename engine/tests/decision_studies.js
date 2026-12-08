// Decision-level studies on sampled positions (no full games):
//   E4d: dice model quality at N=1 -- agreement with exact chance nodes and value lost, vs time
//   E5d: inner opponent depth 0 vs 1 -- how often the agent's choice changes
//   E9:  pruning -- top-M truncation vs the full input set (agreement and value lost), exact dice, N=1
// Writes its tables into results.json (keys E4d, E5d, E9).
// Usage: node tests/decision_studies.js [numStates=30] [numPlayers=4]
const fs = require('fs');
const path = require('path');
const C = require('../catan_core.js');

const numStates = parseInt(process.argv[2] || '30', 10);
const numPlayers = parseInt(process.argv[3] || '4', 10);
const PARAMS = C.evalParams('full');

function sampleStates(count, seedBase) {
  const states = [];
  let seed = seedBase;
  while (states.length < count) {
    seed += 1;
    const policies = [];
    for (let p = 0; p < numPlayers; p++) {
      policies.push(C.makeBaselinePolicy());
    }
    const game = C.createGame({ seed: seed, nP: numPlayers, policies: policies, trading: false });
    const stopTurn = 4 + (seed * 13) % 70;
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
    if (C.generatePlans(s, s.cur, { maxPlans: 8, spotsPerType: 3, maxBuilds: 4, towardTargets: true }, PARAMS).length < 2) {
      continue;
    }
    states.push(s);
  }
  return states;
}

function timed(fn) {
  const start = Date.now();
  const value = fn();
  return { value: value, ms: Date.now() - start };
}

function valueOfPlanUnder(reference, plan) {
  const key = C.stateKey(plan.state);
  for (const c of reference.candidates) {
    if (C.stateKey(c.plan.state) === key) {
      return c.score;
    }
  }
  return null;
}

function main() {
  const out = {};
  const states = sampleStates(numStates, 70000);
  console.log('sampled ' + states.length + ' states with ' + numPlayers + ' players');

  // E4d: dice models vs exact at N=1 (same truncated input set, so values are comparable)
  const models = [
    { label: 'Nominal (certainty equivalent)', cfg: { dice: 'nominal' } },
    { label: 'Scenario K=4', cfg: { dice: 'scenario', K: 4 } },
    { label: 'Scenario K=16', cfg: { dice: 'scenario', K: 16 } },
    { label: 'Scenario K=64', cfg: { dice: 'scenario', K: 64 } }
  ];
  const diceRows = models.map(function (m) { return { label: m.label, agree: 0, loss: 0, ms: 0 }; });
  let exactMs = 0;
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const exact = timed(function () { return C.solve(s, { N: 1, dice: 'exact', params: PARAMS }); });
    exactMs += exact.ms;
    const bestKey = C.stateKey(exact.value.best.plan.state);
    for (let k = 0; k < models.length; k++) {
      const cfg = Object.assign({ N: 1, params: PARAMS, seed: 1234 + i }, models[k].cfg);
      const r = timed(function () { return C.solve(s, cfg); });
      diceRows[k].ms += r.ms;
      if (C.stateKey(r.value.best.plan.state) === bestKey) {
        diceRows[k].agree += 1;
      } else {
        diceRows[k].loss += exact.value.best.score - valueOfPlanUnder(exact.value, r.value.best.plan);
      }
    }
    console.log('  E4d state ' + (i + 1) + '/' + states.length + ' exact ' + exact.ms + ' ms');
  }
  out.E4d = {
    title: 'Dice model quality at N=1 on ' + states.length + ' sampled positions (' + numPlayers + ' players): agreement with exact chance nodes',
    concept: 'Stochastic MPC approximations vs exact expectation',
    rows: diceRows.map(function (r) {
      return { label: r.label, agreementWithExact: r.agree / states.length, meanValueLost: r.loss / states.length, msPerDecision: r.ms / states.length };
    }).concat([{ label: 'Exact chance nodes (reference)', agreementWithExact: 1, meanValueLost: 0, msPerDecision: exactMs / states.length }])
  };

  // E5d: inner depth of the opponent model
  let changed = 0;
  let ms0 = 0;
  let ms1 = 0;
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const a = timed(function () { return C.solve(s, { N: 1, dice: 'scenario', K: 16, seed: 99 + i, innerDepth: 0, params: PARAMS }); });
    const b = timed(function () { return C.solve(s, { N: 1, dice: 'scenario', K: 16, seed: 99 + i, innerDepth: 1, params: PARAMS }); });
    ms0 += a.ms;
    ms1 += b.ms;
    if (C.stateKey(a.value.best.plan.state) !== C.stateKey(b.value.best.plan.state)) {
      changed += 1;
    }
  }
  out.E5d = {
    title: 'Opponent inner depth inside the tree (N=1, K=16): one-step vs one-round own lookahead',
    concept: 'Approximation of the perfect-thinker model',
    rows: [
      { label: 'Inner depth 0 (default)', msPerDecision: ms0 / states.length },
      { label: 'Inner depth 1', msPerDecision: ms1 / states.length, agentChoiceChangedShare: changed / states.length }
    ]
  };
  console.log('  E5d done');

  // E9: pruning with exact dice at N=1 against the untruncated input set (3-player positions are cheaper)
  const pruneRows = [4, 8, 16].map(function (M) { return { label: 'Top M = ' + M, M: M, agree: 0, loss: 0, ms: 0 }; });
  let fullMs = 0;
  const pruneStates = states.slice(0, Math.min(states.length, 15));
  for (let i = 0; i < pruneStates.length; i++) {
    const s = pruneStates[i];
    const full = timed(function () { return C.solve(s, { N: 1, dice: 'nominal', truncate: false, params: PARAMS }); });
    fullMs += full.ms;
    const bestKey = C.stateKey(full.value.best.plan.state);
    for (const row of pruneRows) {
      const r = timed(function () { return C.solve(s, { N: 1, dice: 'nominal', M: row.M, oppM: Math.max(2, row.M - 2), params: PARAMS }); });
      row.ms += r.ms;
      if (C.stateKey(r.value.best.plan.state) === bestKey) {
        row.agree += 1;
      } else {
        const v = valueOfPlanUnder(full.value, r.value.best.plan);
        row.loss += v === null ? 0 : full.value.best.score - v;
      }
    }
  }
  out.E9 = {
    title: 'Pruning: top-M input set vs the full input set (N=1, nominal dice, ' + pruneStates.length + ' positions)',
    concept: 'Approximate (truncated) input set',
    rows: pruneRows.map(function (r) {
      return { label: r.label, agreementWithFull: r.agree / pruneStates.length, meanValueLost: r.loss / pruneStates.length, msPerDecision: r.ms / pruneStates.length };
    }).concat([{ label: 'Full input set (reference)', agreementWithFull: 1, meanValueLost: 0, msPerDecision: fullMs / pruneStates.length }])
  };
  console.log('  E9 done');

  const resultsFile = path.join(__dirname, '..', 'results.json');
  let results = { meta: {}, experiments: {} };
  if (fs.existsSync(resultsFile)) {
    results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
  }
  for (const key in out) {
    results.experiments[key] = out[key];
  }
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 1));
  fs.writeFileSync(path.join(__dirname, '..', 'logs', 'decision_studies.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main();
