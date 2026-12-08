// ===================================================================
// MPC policy: the receding-horizon controller as a player.
// Each turn: solve the N-round problem, execute only the first plan, re-solve next turn.
// ===================================================================

function makeMpcPolicy(options) {
  const opts = options || {};
  const cfg = solverConfig(opts);
  cfg.params = evalParams(opts.params);
  const placement = opts.placement || 'pips';
  const baseline = makeBaselinePolicy();
  const valueCache = new Map();
  const label = opts.label || ((cfg.oppModel === 'paranoid' ? 'Robust MPC' : 'MPC') + ' N=' + cfg.N);
  const policy = {
    name: label,
    kind: 'mpc',
    cfg: cfg,
    placement: placement,
    chooseSetup: function (s) {
      if (placement === 'mpc') {
        return chooseSetupMaxn(s, { params: cfg.params, depth: opts.setupDepth, timeBudgetMs: opts.setupTimeMs });
      }
      return baseline.chooseSetup(s);
    },
    chooseTurn: function (s, game) {
      const runCfg = solverConfig(cfg);
      runCfg.seed = game ? game.seed : cfg.seed;
      const result = solve(s, runCfg);
      const info = {
        effectiveN: result.effectiveN,
        nodes: result.totalNodes || result.nodes,
        timeMs: result.timeMs,
        value: result.best.score,
        predictedVP: Array.from(result.best.value.traj),
        candidates: result.candidates.length
      };
      if (game && game.record) {
        info.explain = explainResult(s, result);
      }
      return { actions: result.best.plan.actions, info: info };
    },
    chooseDiscard: function (s, p) {
      return lookaheadDiscard(s, p, cfg.params);
    },
    chooseRobber: function (s) {
      return chooseRobberByValue(s, s.cur, cfg.params);
    },
    // Own evaluation of a proposed trade, from this player's perspective, at this player's horizon.
    respondToTrade: function (s, offer, game) {
      const me = offer.to;
      const runCfg = solverConfig(cfg);
      runCfg.seed = game ? game.seed : cfg.seed;
      const key = stateKey(s) + '#' + me;
      let before = valueCache.get(key);
      if (before === undefined) {
        before = positionValue(s, me, runCfg)[me];
        valueCache.clear();
        valueCache.set(key, before);
      }
      const st = cloneState(s);
      doPlayerTrade(st, offer.from, offer.to, offer.give, offer.get);
      const after = positionValue(st, me, runCfg)[me];
      const dV = after - before;
      return { accept: dV > TRADE_EPSILON, dV: dV };
    },
    proposeTrades: true
  };
  return policy;
}

function makePolicy(spec) {
  if (spec.type === 'baseline') {
    const policy = makeBaselinePolicy();
    if (spec.placement === 'mpc') {
      policy.name = 'Baseline + MPC placement';
      policy.chooseSetup = function (s) {
        return chooseSetupMaxn(s, { params: evalParams(spec.params), depth: spec.setupDepth || 2 });
      };
    }
    return policy;
  }
  if (spec.type === 'random') {
    return makeRandomPolicy(spec.seed || 1);
  }
  if (spec.type === 'greedy') {
    const greedy = makeMpcPolicy(Object.assign({}, spec, { N: 0, label: 'Greedy (N=0)' }));
    return greedy;
  }
  if (spec.type === 'mpc') {
    return makeMpcPolicy(spec);
  }
  throw new Error('unknown policy type ' + spec.type);
}
