// Hand-checkable scenarios (Section 5b). Each has an expected answer and a one-line reason.
// All positions are on the fixed beginner board. Run: node tests/scenarios.js
const C = require('../catan_core.js');
const T = require('./harness.js');

const SPEC = C.evalParams('spec');
const EXT = C.evalParams('full');

function edgeOf(a, b) {
  for (const e of C.GEO.vertEdges[a]) {
    if (C.GEO.edgeVerts[e].indexOf(b) >= 0) {
      return e;
    }
  }
  throw new Error('no edge ' + a + '-' + b);
}

// spec: { players: [{ settlements, cities, roads: [[a,b],...], hand: [w,b,s,h,o] }], cur, robber, vpTarget }
function position(spec) {
  const board = C.makeBoard('beginner', C.mulberry32(1));
  const nP = spec.players.length;
  const s = C.newState(board, nP, spec.vpTarget || 10);
  s.phase = C.PHASE_MAIN;
  s.rolled = true;
  s.cur = spec.cur || 0;
  s.turn = 40;
  for (let p = 0; p < nP; p++) {
    const ps = spec.players[p];
    for (const v of ps.settlements || []) {
      s.vOwner[v] = p;
      s.vLevel[v] = 1;
      s.settLeft[p] -= 1;
    }
    for (const v of ps.cities || []) {
      s.vOwner[v] = p;
      s.vLevel[v] = 2;
      s.cityLeft[p] -= 1;
    }
    for (const pair of ps.roads || []) {
      s.eOwner[edgeOf(pair[0], pair[1])] = p;
      s.roadsLeft[p] -= 1;
    }
    const hand = ps.hand || [0, 0, 0, 0, 0];
    for (let r = 0; r < 5; r++) {
      s.hand[p * 5 + r] = hand[r];
      s.bank[r] -= hand[r];
    }
  }
  if (spec.robber !== undefined) {
    s.robber = spec.robber;
  }
  const everyone = [];
  for (let p = 0; p < nP; p++) {
    everyone.push(p);
  }
  C.recomputeRoads(s, everyone);
  C.checkInvariants(s);
  return s;
}

function chosenBuilds(result) {
  return result.best.plan.actions.filter(function (a) { return a.type === 'build'; });
}

function solveWith(s, overrides) {
  return C.solve(s, Object.assign({ N: 1, dice: 'scenario', K: 16, seed: 7, params: EXT }, overrides || {}));
}

// four quiet opponents used in several scenarios (2 settlements each, far from the action)
const QUIET = [
  { settlements: [6, 10], roads: [[6, 7], [10, 11]] },
  { settlements: [35, 45], roads: [[35, 36], [45, 46]] },
  { settlements: [52, 5], roads: [[52, 53], [5, 0]] }
];

T.test('S1. At 9 VP with city cards, build the city and win (N=0 and N=1). Reason: +1 VP reaches the target.', function () {
  const s = position({
    players: [
      { settlements: [2, 25, 33], cities: [13, 41, 47], roads: [[2, 3]], hand: [0, 0, 0, 2, 3] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  T.eq(C.victoryPoints(s, 0), 9);
  for (const N of [0, 1]) {
    const result = solveWith(s, { N: N });
    T.eq(result.best.plan.state.winner, 0, 'wins at N=' + N);
    T.ok(chosenBuilds(result).some(function (a) { return a.kind === 'city'; }), 'builds a city');
  }
});

T.test('S2. Refuse a 1:1 trade that hands a rival at 9 VP its last city card. Reason: W falls by about 100.', function () {
  const s = position({
    cur: 1,
    players: [
      { settlements: [41, 50], roads: [[41, 42]], hand: [1, 1, 0, 2, 0] },
      { settlements: [2, 25, 33], cities: [13, 47, 16], roads: [[2, 3]], hand: [0, 0, 1, 1, 3] },
      QUIET[1], QUIET[2]
    ]
  });
  T.eq(C.victoryPoints(s, 1), 9);
  const responder = C.makeMpcPolicy({ N: 1, dice: 'scenario', K: 16, params: EXT });
  const offer = { from: 1, to: 0, give: [0, 0, 1, 0, 0], get: [0, 0, 0, 1, 0] };
  const answer = responder.respondToTrade(s, offer, { seed: 3 });
  T.ok(!answer.accept, 'refuses');
  T.ok(answer.dV < -50, 'dV ' + answer.dV.toFixed(2));
});

T.test('S3. On a 7 with 10 cards, discard the 4 sheep and the wood, keep 3 ore + 2 wheat. Reason: keeps a city for next turn.', function () {
  const s = position({
    players: [
      { settlements: [41, 33], roads: [[41, 42]], hand: [1, 0, 4, 2, 3] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  T.eq(C.discardCount(s, 0), 5);
  const cards = C.lookaheadDiscard(s, 0, EXT);
  T.deepEq(cards, [1, 0, 4, 0, 0]);
});

T.test('S4. Robber goes on the leader\'s best hex, not the hex of the rival closest in score. Reason: W_i subtracts only the strongest rival.', function () {
  // P2 leads (8 VP) with a city on brick 6 (hex 4); P3 (3 VP) sits on ore 8 (hex 11)
  const s = position({
    players: [
      { settlements: [41, 12], hand: [0, 0, 0, 0, 0] },
      { settlements: [16, 47], cities: [9, 30, 24], hand: [1, 0, 0, 0, 0] },
      { settlements: [36, 43, 53], hand: [1, 0, 0, 0, 0] },
      { settlements: [5, 26], hand: [0, 0, 0, 0, 0] }
    ]
  });
  const choice = C.chooseRobberByValue(s, 0, EXT);
  let touchesLeader = false;
  for (const v of C.GEO.hexVerts[choice.hex]) {
    if (s.vOwner[v] === 1) {
      touchesLeader = true;
    }
  }
  T.ok(touchesLeader, 'robber hex touches the leader (hex ' + choice.hex + ')');
  T.eq(choice.victim, 1, 'steals from the leader');
});

T.test('S5. Save for a city instead of trading ore for a road (N=1). Reason: wheat income makes the city likely next round.', function () {
  const s = position({
    players: [
      { settlements: [41, 50, 15], roads: [[41, 42]], hand: [1, 0, 0, 1, 4] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  const result = solveWith(s, { N: 1 });
  T.ok(result.best.plan.state.hand[4] >= 3, 'keeps the 3 ore');
});

T.test('S6. With the spec evaluator, N=0 spends ore on a road; N=1 finds the save-then-city plan. Reason: only lookahead sees next turn.', function () {
  const s = position({
    players: [
      { settlements: [41, 50, 15], roads: [[41, 42]], hand: [1, 0, 0, 1, 4] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  const n0 = solveWith(s, { N: 0, params: SPEC });
  const n1 = solveWith(s, { N: 1, params: SPEC });
  T.ok(n0.best.plan.state.hand[4] < 3, 'N=0 trades ore away');
  T.ok(n1.best.plan.state.hand[4] >= 3, 'N=1 keeps the ore');
});

T.test('S7. Build the settlement on the 10-pip spot, not the 3-pip spot. Reason: more production.', function () {
  // P1 network reaches v24 (brick 10, wood 3, ore 8) and v22 (brick 10, 3:1); P3 holds longest road (6)
  const s = position({
    players: [
      { settlements: [13], roads: [[13, 12], [12, 22], [13, 20], [20, 24]], hand: [1, 1, 1, 1, 0] },
      QUIET[0],
      { settlements: [35, 45], roads: [[35, 36], [36, 37], [37, 45], [45, 46], [46, 43], [43, 34]] },
      QUIET[2]
    ]
  });
  for (const N of [0, 1]) {
    const builds = chosenBuilds(solveWith(s, { N: N }));
    T.ok(builds.length === 1 && builds[0].kind === 'settlement' && builds[0].at === 24, 'settles v24 at N=' + N);
  }
});

T.test('S8. Pay with the 2:1 sheep port, not the 4:1 bank. Reason: funding uses the best rate.', function () {
  const s = position({
    players: [
      { settlements: [39, 30], roads: [[39, 38], [38, 42]], hand: [1, 0, 3, 1, 0] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  T.eq(C.bankRate(s, 0, 2), 2);
  const result = solveWith(s, { N: 0 });
  const builds = chosenBuilds(result);
  T.ok(builds.some(function (a) { return a.kind === 'settlement'; }), 'builds a settlement');
  T.eq(result.best.plan.state.hand[2], 0, 'paid 2 sheep for brick, 1 sheep to the settlement');
});

T.test('S9. At 8 VP, the 5th road takes longest road (+2) and wins. Reason: reaches 10 VP.', function () {
  const s = position({
    players: [
      { settlements: [2, 33, 47], cities: [41, 25], roads: [[2, 3], [3, 14], [14, 19], [19, 29]], hand: [1, 1, 0, 0, 0] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  T.eq(C.victoryPoints(s, 0), 7);
  s.vOwner[13] = 0;
  s.vLevel[13] = 1;
  s.settLeft[0] -= 1;
  T.eq(C.victoryPoints(s, 0), 8);
  T.eq(s.roadLen[0], 4);
  const result = solveWith(s, { N: 0 });
  T.eq(result.best.plan.state.winner, 0, 'wins with longest road');
});

T.test('S10. Refuse a generous 2-for-1 from the leader at 9 VP. Reason: it gives the leader the win; relative value beats absolute gain.', function () {
  const s = position({
    cur: 1,
    players: [
      { settlements: [41, 50], roads: [[41, 42]], hand: [1, 1, 0, 2, 0] },
      { settlements: [2, 25, 33], cities: [13, 47, 16], roads: [[2, 3]], hand: [0, 0, 0, 1, 5] },
      QUIET[1], QUIET[2]
    ]
  });
  const responder = C.makeMpcPolicy({ N: 1, dice: 'scenario', K: 16, params: EXT });
  const offer = { from: 1, to: 0, give: [0, 0, 0, 0, 2], get: [0, 0, 0, 1, 0] };
  const answer = responder.respondToTrade(s, offer, { seed: 3 });
  T.ok(!answer.accept, 'refuses');
});

T.test('S11. Accept a fair 1:1 between two trailing players while a third leads. Reason: both gain and the leader is unchanged.', function () {
  // P2 (proposer) completes a city now; P1 (responder) completes settlement cards for v47 next turn
  const s = position({
    cur: 1,
    players: [
      { settlements: [41, 50], roads: [[41, 42], [42, 47]], hand: [1, 1, 0, 1, 1] },
      { settlements: [25, 33], roads: [[25, 26]], hand: [0, 0, 1, 2, 2] },
      { settlements: [11, 2], cities: [35, 45], roads: [[35, 36], [45, 46]] },
      QUIET[2]
    ]
  });
  const offer = { from: 1, to: 0, give: [0, 0, 1, 0, 0], get: [0, 0, 0, 0, 1] };
  const responder = C.makeMpcPolicy({ N: 1, dice: 'scenario', K: 16, params: EXT });
  const answer = responder.respondToTrade(s, offer, { seed: 3 });
  T.ok(answer.accept, 'responder accepts, dV ' + answer.dV.toFixed(2));
  const before = C.solve(s, { N: 1, dice: 'scenario', K: 16, seed: 3, params: EXT }).best.score;
  const st = C.cloneState(s);
  C.doPlayerTrade(st, 1, 0, offer.give, offer.get);
  const after = C.solve(st, { N: 1, dice: 'scenario', K: 16, seed: 3, params: EXT }).best.score;
  T.ok(after - before > C.TRADE_EPSILON, 'proposer gains too: ' + (after - before).toFixed(2));
});

T.test('S12. Same state and seed give the same decision and values. Reason: reproducibility of logged decisions.', function () {
  const s = position({
    players: [
      { settlements: [41, 50, 15], roads: [[41, 42]], hand: [1, 1, 1, 2, 2] },
      QUIET[0], QUIET[1], QUIET[2]
    ]
  });
  const a = C.explain(s, { N: 2, dice: 'scenario', K: 8, seed: 11, params: EXT });
  const b = C.explain(s, { N: 2, dice: 'scenario', K: 8, seed: 11, params: EXT });
  T.eq(JSON.stringify(a.candidates), JSON.stringify(b.candidates));
  T.eq(a.sentence, b.sentence);
});

T.test('S13. Max^n consistency holds in the tree (opponents pick their own best plan). Reason: perfect-thinker model.', function () {
  const s = position({
    players: [
      { settlements: [41, 50, 15], roads: [[41, 42]], hand: [1, 1, 1, 2, 2] },
      { settlements: [7, 26], roads: [[7, 8], [26, 40]], hand: [2, 2, 1, 1, 0] },
      QUIET[1], QUIET[2]
    ]
  });
  C.solve(s, { N: 2, dice: 'scenario', K: 4, seed: 5, params: EXT, checkConsistency: true });
});

T.report();
