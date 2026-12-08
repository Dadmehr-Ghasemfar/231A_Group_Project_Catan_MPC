// ===================================================================
// game runner: one game with seeded streams, invariants, logs
// Streams: board (seed,0), dice (seed,1), steals (seed,2). The dice stream is
// consumed exactly once per turn, so every policy sees the same dice for a seed.
// ===================================================================

function createGame(config) {
  const seed = config.seed >>> 0;
  const board = makeBoard(config.layout || 'random', mulberry32(hashInts(seed, 0)));
  const state = newState(board, config.nP || 4, config.vpTarget || 10);
  return {
    seed: seed,
    state: state,
    diceRng: mulberry32(hashInts(seed, 1)),
    stealRng: mulberry32(hashInts(seed, 2)),
    policies: config.policies,
    trading: config.trading !== false,
    maxTurns: config.maxTurns || MAX_TURNS_DEFAULT,
    check: config.checkInvariants !== false,
    record: config.record === true,
    log: [],
    tradeLog: [],
    decisions: [],
    timeline: [],
    rolls: [],
    tradesExecuted: 0,
    offersAsked: 0,
    offersAccepted: 0,
    refusalsOfLeader: 0
  };
}

function logEvent(game, text, extra) {
  if (!game.record) {
    return;
  }
  const entry = { turn: game.state.turn, player: game.state.cur, text: text };
  if (extra) {
    entry.extra = extra;
  }
  game.log.push(entry);
}

function playSetupStep(game) {
  const s = game.state;
  const p = s.cur;
  const policy = game.policies[p];
  const choice = policy.chooseSetup(s);
  logEvent(game, 'P' + (p + 1) + ' placed a settlement at v' + choice.v + ' (' + vertexLabel(s.board, choice.v) + ')');
  doAction(s, { type: 'setupSettlement', v: choice.v }, true);
  doAction(s, { type: 'setupRoad', e: choice.e }, true);
  if (game.check) {
    checkInvariants(s);
  }
}

function applyDiscardChoice(game, q, cards) {
  const s = game.state;
  const k = discardCount(s, q);
  let count = 0;
  for (let r = 0; r < NUM_RES; r++) {
    if (cards[r] < 0 || cards[r] > s.hand[q * NUM_RES + r] + 1e-9) {
      throw new Error('illegal discard by P' + (q + 1));
    }
    count += cards[r];
  }
  if (count !== k) {
    throw new Error('wrong discard count by P' + (q + 1));
  }
  doAction(s, { type: 'discard', player: q, cards: cards }, false);
  logEvent(game, 'P' + (q + 1) + ' discarded ' + cardsLabel(cards));
}

// Moves the robber and steals one random card (steal stream) from the chosen victim.
function applyRobberChoice(game, hex, chosenVictim) {
  const s = game.state;
  if (hex === s.robber || hex < 0 || hex >= GEO.numHexes) {
    throw new Error('illegal robber move');
  }
  const victims = robberVictims(s, hex, s.cur);
  let victim = chosenVictim;
  if (victims.length === 0) {
    victim = -1;
  } else if (victims.indexOf(victim) < 0) {
    throw new Error('illegal robber victim');
  }
  let stolen = -1;
  if (victim >= 0) {
    const pool = [];
    for (let r = 0; r < NUM_RES; r++) {
      const count = Math.round(s.hand[victim * NUM_RES + r]);
      for (let c = 0; c < count; c++) {
        pool.push(r);
      }
    }
    stolen = pool[randInt(game.stealRng, pool.length)];
  }
  doAction(s, { type: 'robber', hex: hex, victim: victim, stolen: stolen }, false);
  const where = s.board.hexRes[hex] === DESERT ? 'the desert' : RESOURCES[s.board.hexRes[hex]] + ' ' + s.board.hexNum[hex];
  logEvent(game, 'P' + (s.cur + 1) + ' moved the robber to ' + where + (victim >= 0 ? ' and stole from P' + (victim + 1) : ''));
  return stolen;
}

function resolveRoll(game, sum) {
  const s = game.state;
  doAction(s, { type: 'rollResult', sum: sum }, false);
  game.rolls.push(sum);
  if (sum !== 7) {
    return;
  }
  for (let q = 0; q < s.nP; q++) {
    if (discardCount(s, q) > 0) {
      applyDiscardChoice(game, q, game.policies[q].chooseDiscard(s, q));
    }
  }
  const robber = game.policies[s.cur].chooseRobber(s);
  applyRobberChoice(game, robber.hex, robber.victim);
}

function playMainTurn(game) {
  const s = game.state;
  const p = s.cur;
  const sum = rollDice(game.diceRng);
  resolveRoll(game, sum);
  logEvent(game, 'P' + (p + 1) + ' rolled ' + sum);
  if (game.check) {
    checkInvariants(s);
  }
  const policy = game.policies[p];
  if (game.trading && policy.proposeTrades) {
    runTradePhase(game);
  }
  if (s.phase === PHASE_OVER) {
    return;
  }
  const snapshot = game.record ? cloneState(s) : null;
  const result = policy.chooseTurn(s, game);
  for (const a of result.actions) {
    doAction(s, a, true);
    if (s.phase === PHASE_OVER) {
      break;
    }
  }
  if (result.info && game.record) {
    game.decisions.push({ turn: snapshot.turn, player: p, info: result.info, state: snapshot, actions: result.actions, cfg: policy.cfg });
  }
  trackPrediction(game, p, result.info);
  if (result.actions.length > 0) {
    logEvent(game, 'P' + (p + 1) + ': ' + planLabel(s.board, { actions: result.actions }));
  }
  if (game.check) {
    checkInvariants(s);
  }
  if (s.phase === PHASE_OVER) {
    recordTimeline(game);
    return;
  }
  doAction(s, { type: 'end' }, true);
  recordTimeline(game);
}

// VP of every player after each main-phase turn (for open-loop vs closed-loop plots).
function recordTimeline(game) {
  if (!game.record) {
    return;
  }
  const s = game.state;
  const vp = [];
  for (let p = 0; p < s.nP; p++) {
    vp.push(victoryPoints(s, p));
  }
  game.timeline.push({ turn: s.phase === PHASE_OVER ? s.turn : s.turn - 1, vp: vp });
}

// Open-loop prediction vs closed-loop outcome: the plan's predicted VP after each of
// the player's next N turns, against the VP actually reached after those turns.
function trackPrediction(game, p, info) {
  if (!game.keepPredictions) {
    return;
  }
  if (!game.vpHistory) {
    game.vpHistory = [];
    game.openPredictions = [];
    for (let q = 0; q < game.state.nP; q++) {
      game.vpHistory.push([]);
    }
  }
  const history = game.vpHistory[p];
  history.push(victoryPoints(game.state, p));
  const index = history.length - 1;
  if (info && info.predictedVP && info.effectiveN > 0) {
    game.openPredictions.push({ player: p, index: index, N: info.effectiveN, traj: info.predictedVP, nP: game.state.nP, errors: {} });
  }
  for (const pred of game.openPredictions) {
    if (pred.player !== p) {
      continue;
    }
    const lead = index - pred.index;
    if (lead >= 1 && lead <= pred.N) {
      pred.errors[lead] = Math.abs(pred.traj[lead * pred.nP + p] - history[index]);
    }
  }
  game.predictions = game.openPredictions.filter(function (pred) { return Object.keys(pred.errors).length > 0; });
}

function stepGame(game) {
  const s = game.state;
  if (s.phase === PHASE_SETUP) {
    playSetupStep(game);
    return;
  }
  if (s.phase === PHASE_MAIN) {
    if (s.turn >= game.maxTurns) {
      s.phase = PHASE_OVER;
      s.winner = -1;
      return;
    }
    playMainTurn(game);
  }
}

function playGame(config) {
  const game = createGame(config);
  while (game.state.phase !== PHASE_OVER) {
    stepGame(game);
  }
  return summarizeGame(game);
}

function summarizeGame(game) {
  const s = game.state;
  const vp = [];
  for (let p = 0; p < s.nP; p++) {
    vp.push(victoryPoints(s, p));
  }
  return {
    seed: game.seed,
    winner: s.winner,
    turns: s.turn,
    vp: vp,
    tradesExecuted: game.tradesExecuted,
    offersAsked: game.offersAsked,
    offersAccepted: game.offersAccepted,
    refusalsOfLeader: game.refusalsOfLeader,
    log: game.record ? game.log : undefined,
    tradeLog: game.record ? game.tradeLog : undefined,
    decisions: game.record ? game.decisions : undefined,
    game: game.record ? game : undefined
  };
}

