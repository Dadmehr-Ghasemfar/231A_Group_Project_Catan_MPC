// ===================================================================
// trading between perfect thinkers
// A player trade executes only if dV_proposer > eps AND dV_responder > eps,
// each computed by that player's own evaluator and horizon (individual rationality).
// ===================================================================

const TRADE_EPSILON = 0.01;
const MAX_PLAYER_TRADES = 3;
const TRADES_CONFIRMED_PER_ROUND = 3;

// All multisets of 1 or 2 cards a player can hand over.
function cardBundles(s, p) {
  const bundles = [];
  for (let r = 0; r < NUM_RES; r++) {
    if (s.hand[p * NUM_RES + r] >= 1 - 1e-9) {
      const one = [0, 0, 0, 0, 0];
      one[r] = 1;
      bundles.push(one);
    }
  }
  for (let r = 0; r < NUM_RES; r++) {
    for (let q = r; q < NUM_RES; q++) {
      const two = [0, 0, 0, 0, 0];
      two[r] += 1;
      two[q] += 1;
      let ok = true;
      for (let k = 0; k < NUM_RES; k++) {
        if (s.hand[p * NUM_RES + k] < two[k] - 1e-9) {
          ok = false;
        }
      }
      if (ok) {
        bundles.push(two);
      }
    }
  }
  return bundles;
}

// Every legal offer from the active player to each opponent: 1:1, 1:2, 2:1, 2:2, disjoint types.
function enumerateOffers(s, from) {
  const offers = [];
  const gives = cardBundles(s, from);
  for (let to = 0; to < s.nP; to++) {
    if (to === from) {
      continue;
    }
    const gets = cardBundles(s, to);
    for (const give of gives) {
      for (const get of gets) {
        let overlap = false;
        for (let r = 0; r < NUM_RES; r++) {
          if (give[r] > 0 && get[r] > 0) {
            overlap = true;
          }
        }
        if (!overlap) {
          offers.push({ from: from, to: to, give: give, get: get });
        }
      }
    }
  }
  return offers;
}

function offerLabel(offer) {
  return 'P' + (offer.from + 1) + ' gives ' + cardsLabel(offer.give) + ' to P' + (offer.to + 1) + ' for ' + cardsLabel(offer.get);
}

function leaderOf(s) {
  let best = -1;
  let bestVp = -1;
  let tie = false;
  for (let p = 0; p < s.nP; p++) {
    const vp = victoryPoints(s, p);
    if (vp > bestVp) {
      bestVp = vp;
      best = p;
      tie = false;
    } else if (vp === bestVp) {
      tie = true;
    }
  }
  return tie ? -1 : best;
}

// Proposer side: screen every offer with the cheap one-round model (both sides must
// look positive), confirm the best few with the proposer's own full MPC value, and
// return them best first. Pruning is the only approximation; acceptance always uses
// the full values.
function rankOffers(s, policy, game, record) {
  const p = s.cur;
  const params = policy.cfg.params;
  const offers = enumerateOffers(s, p);
  const baseScreen = [];
  for (let q = 0; q < s.nP; q++) {
    baseScreen.push(ownLookaheadValue(s, q, params));
  }
  const screened = [];
  const considered = [];
  for (const offer of offers) {
    const st = cloneState(s);
    doPlayerTrade(st, offer.from, offer.to, offer.give, offer.get);
    const screenProp = ownLookaheadValue(st, p, params) - baseScreen[p];
    const screenResp = ownLookaheadValue(st, offer.to, params) - baseScreen[offer.to];
    const entry = { offer: offer, screenProp: screenProp, screenResp: screenResp, outcome: '', reason: '' };
    if (screenProp <= TRADE_EPSILON) {
      entry.outcome = 'screened out';
      entry.reason = 'not worth it to the proposer (cheap check)';
    } else if (screenResp <= TRADE_EPSILON) {
      entry.outcome = 'screened out';
      entry.reason = 'responder would not gain (cheap check)';
    } else {
      screened.push(entry);
    }
    if (record) {
      considered.push(entry);
    }
  }
  screened.sort(function (a, b) { return b.screenProp - a.screenProp; });
  const confirm = screened.slice(0, TRADES_CONFIRMED_PER_ROUND);
  for (let i = TRADES_CONFIRMED_PER_ROUND; i < screened.length; i++) {
    screened[i].outcome = 'not asked';
    screened[i].reason = 'ranked below the top ' + TRADES_CONFIRMED_PER_ROUND + ' by the cheap check';
  }
  const runCfg = solverConfig(policy.cfg);
  runCfg.seed = game ? game.seed : runCfg.seed;
  runCfg.timeBudgetMs = 0;
  const before = confirm.length > 0 ? solveFixed(s, runCfg, runCfg.N, 0).best.score : 0;
  for (const entry of confirm) {
    const st = cloneState(s);
    doPlayerTrade(st, entry.offer.from, entry.offer.to, entry.offer.give, entry.offer.get);
    entry.dVprop = solveFixed(st, runCfg, runCfg.N, 0).best.score - before;
    if (entry.dVprop <= TRADE_EPSILON) {
      entry.outcome = 'not proposed';
      entry.reason = 'proposer loses value under its full MPC (dV ' + fmtSigned(entry.dVprop) + ')';
    }
  }
  const ranked = confirm.filter(function (e) { return e.dVprop > TRADE_EPSILON; });
  ranked.sort(function (a, b) { return b.dVprop - a.dVprop; });
  return { ranked: ranked, considered: considered, enumerated: offers.length };
}

// One trade round, split in steps so the GUI can wait for a human responder:
// beginTradeRound -> answerOffer (per ranked offer, best first) -> endTradeRound.
function beginTradeRound(game) {
  const s = game.state;
  const policy = game.policies[s.cur];
  const result = rankOffers(s, policy, game, game.record);
  return { proposer: s.cur, leader: leaderOf(s), ranked: result.ranked, considered: result.considered, enumerated: result.enumerated, next: 0, executed: null };
}

// Records the responder's answer; executes the trade if both sides gain. Returns true if executed.
function answerOffer(game, round, entry, answer) {
  const s = game.state;
  entry.dVresp = answer.dV;
  game.offersAsked += 1;
  const proposerAgrees = round.humanProposer === true || entry.dVprop > TRADE_EPSILON;
  if (answer.dV > TRADE_EPSILON && proposerAgrees) {
    entry.outcome = 'executed';
    entry.reason = answer.human ? 'accepted by you' : 'both sides gain';
    game.offersAccepted += 1;
    const o = entry.offer;
    if (!isLegalPlayerTrade(s, o.from, o.to, o.give, o.get)) {
      throw new Error('illegal player trade');
    }
    if (!answer.human && !round.humanProposer && !(entry.dVprop > TRADE_EPSILON && entry.dVresp > TRADE_EPSILON)) {
      throw new Error('trade executed without both dV > eps');
    }
    doAction(s, { type: 'trade', from: o.from, to: o.to, give: o.give, get: o.get }, true);
    game.tradesExecuted += 1;
    round.executed = entry;
    const proposerText = round.humanProposer ? 'your offer' : 'dV ' + fmtSigned(entry.dVprop);
    logEvent(game, offerLabel(o) + ' (' + proposerText + ' / ' + (answer.human ? 'accepted by you' : 'dV ' + fmtSigned(entry.dVresp)) + ')');
    return true;
  }
  entry.outcome = 'refused';
  if (answer.human) {
    entry.reason = 'declined by you';
  } else if (round.leader === round.proposer) {
    game.refusalsOfLeader += 1;
    entry.reason = 'helps the leader, who is at ' + victoryPoints(s, round.proposer) + ' VP';
  } else {
    entry.reason = 'responder loses value (dV ' + fmtSigned(answer.dV) + ')';
  }
  return false;
}

function endTradeRound(game, round) {
  if (!game.record) {
    return;
  }
  const s = game.state;
  game.tradeLog.push({
    turn: s.turn,
    proposer: round.proposer,
    enumerated: round.enumerated,
    offers: round.considered.map(function (e) {
      return {
        label: offerLabel(e.offer),
        to: e.offer.to,
        give: e.offer.give,
        get: e.offer.get,
        screenProp: e.screenProp,
        screenResp: e.screenResp,
        dVprop: e.dVprop,
        dVresp: e.dVresp,
        outcome: e.outcome,
        reason: e.reason
      };
    })
  });
}

function runTradePhase(game) {
  const s = game.state;
  const policy = game.policies[s.cur];
  if (!policy.proposeTrades || !policy.cfg) {
    return;
  }
  for (let r = 0; r < MAX_PLAYER_TRADES; r++) {
    if (s.tradesThisTurn >= MAX_PLAYER_TRADES || s.phase !== PHASE_MAIN) {
      break;
    }
    const round = beginTradeRound(game);
    for (const entry of round.ranked) {
      const answer = game.policies[entry.offer.to].respondToTrade(s, entry.offer, game);
      if (answerOffer(game, round, entry, answer)) {
        break;
      }
    }
    endTradeRound(game, round);
    if (!round.executed) {
      break;
    }
  }
}
