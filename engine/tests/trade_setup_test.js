// Trading protocol and setup optimizer tests. Run: node tests/trade_setup_test.js
const C = require('../catan_core.js');
const T = require('./harness.js');

T.test('offer enumeration: 1-2 cards each way, disjoint types, only cards the sides hold', function () {
  const board = C.makeBoard('beginner', C.mulberry32(1));
  const s = C.newState(board, 4, 10);
  s.phase = C.PHASE_MAIN;
  s.rolled = true;
  s.hand.set([2, 1, 0, 0, 0], 0);
  s.hand.set([0, 0, 1, 1, 0], 5);
  for (let r = 0; r < 5; r++) {
    s.bank[r] -= s.hand[r] + s.hand[5 + r];
  }
  const offers = C.enumerateOffers(s, 0);
  T.ok(offers.length > 0, 'some offers');
  for (const o of offers) {
    T.ok(C.isLegalPlayerTrade(s, o.from, o.to, o.give, o.get), 'legal ' + JSON.stringify(o));
  }
  // P1 bundles: {w},{b},{w,w},{w,b} = 4; P2 bundles: {s},{h},{s,h} = 3; all disjoint -> 12 offers to P2
  T.eq(offers.filter(function (o) { return o.to === 1; }).length, 12);
  T.eq(offers.filter(function (o) { return o.to === 2; }).length, 0, 'P3 holds nothing');
});

T.test('every executed trade had dV_proposer > eps and dV_responder > eps (4 recorded games, all MPC N=1)', function () {
  let executed = 0;
  let refused = 0;
  for (let g = 0; g < 4; g++) {
    const policies = [];
    for (let p = 0; p < 4; p++) {
      policies.push(C.makePolicy({ type: 'mpc', N: 1, dice: 'scenario', K: 4 }));
    }
    const game = C.createGame({ seed: 4200 + g, policies: policies, trading: true, record: true, maxTurns: 120 });
    while (game.state.phase !== C.PHASE_OVER) {
      C.stepGame(game);
    }
    for (const round of game.tradeLog) {
      for (const o of round.offers) {
        if (o.outcome === 'executed') {
          executed += 1;
          T.ok(o.dVprop > C.TRADE_EPSILON && o.dVresp > C.TRADE_EPSILON, 'both sides gained');
        }
        if (o.outcome === 'refused') {
          refused += 1;
          T.ok(!(o.dVresp > C.TRADE_EPSILON), 'refusal means responder did not gain');
        }
      }
      T.ok(round.offers.filter(function (o) { return o.outcome === 'executed'; }).length <= 1, 'at most one trade per round');
    }
    T.eq(game.tradesExecuted, game.tradeLog.reduce(function (n, r) {
      return n + r.offers.filter(function (o) { return o.outcome === 'executed'; }).length;
    }, 0));
  }
  console.log('    executed ' + executed + ', refused ' + refused);
  T.ok(executed > 0, 'some trades happen');
});

T.test('at most 3 player trades per turn', function () {
  const policies = [];
  for (let p = 0; p < 4; p++) {
    policies.push(C.makePolicy({ type: 'mpc', N: 0 }));
  }
  const game = C.createGame({ seed: 77, policies: policies, trading: true, record: true, maxTurns: 80 });
  while (game.state.phase !== C.PHASE_OVER) {
    C.stepGame(game);
    T.ok(game.state.tradesThisTurn <= 3, 'limit');
  }
});

T.test('setup: MPC draft picks are legal and every pick is among the top 12 by v(s)', function () {
  for (let seed = 0; seed < 5; seed++) {
    const board = C.makeBoard('random', C.mulberry32(C.hashInts(seed, 0)));
    let s = C.newState(board, 4, 10);
    while (s.phase === C.PHASE_SETUP) {
      const top = C.topSetupCandidates(s, 12).map(function (c) { return c.v; });
      const choice = C.chooseSetupMaxn(s, { depth: 2 });
      T.ok(top.indexOf(choice.v) >= 0, 'candidate');
      T.eq(C.illegalReason(s, { type: 'setupSettlement', v: choice.v }), '');
      s = C.cloneState(s);
      C.doAction(s, { type: 'setupSettlement', v: choice.v }, true);
      C.doAction(s, { type: 'setupRoad', e: choice.e }, true);
    }
    C.checkInvariants(s);
    T.eq(s.phase, C.PHASE_MAIN);
  }
});

T.test('setup: v(s) rewards pips, completing a pair and ports', function () {
  const board = C.makeBoard('beginner', C.mulberry32(1));
  const s = C.newState(board, 4, 10);
  const rich = C.vertexScore(s, 0, 33).total;
  const poor = C.vertexScore(s, 0, 0).total;
  T.ok(rich > poor, '11-pip spot beats 3-pip spot');
  const port = C.vertexScore(s, 0, 1);
  T.ok(port.port > 0, 'port vertex has port value');
});

T.test('setup draft search is reproducible', function () {
  const board = C.makeBoard('random', C.mulberry32(C.hashInts(9, 0)));
  const s = C.newState(board, 4, 10);
  const a = C.chooseSetupMaxn(s, { depth: 2 });
  const b = C.chooseSetupMaxn(s, { depth: 2 });
  T.eq(a.v, b.v);
  T.eq(a.e, b.e);
});

T.report();
