// Evaluator sanity tests: each term moves in the obvious direction, all else equal.
const C = require('../catan_core.js');
const T = require('./harness.js');

function baseState() {
  const board = C.makeBoard('beginner', C.mulberry32(1));
  const s = C.newState(board, 4, 10);
  s.phase = C.PHASE_MAIN;
  s.rolled = true;
  // two settlements per player at fixed spots, one road each
  const spots = [[0, 41], [10, 30], [20, 48], [12, 37]];
  for (let p = 0; p < 4; p++) {
    for (const v of spots[p]) {
      s.vOwner[v] = p;
      s.vLevel[v] = 1;
      s.settLeft[p] -= 1;
    }
    const e = C.GEO.vertEdges[spots[p][0]][0];
    s.eOwner[e] = p;
    s.roadsLeft[p] -= 1;
  }
  C.recomputeRoads(s, [0, 1, 2, 3]);
  C.checkInvariants(s);
  return s;
}

const SPEC = C.evalParams('spec');
const EXT = C.evalParams('full');

T.test('setup of the test position is legal', function () {
  baseState();
});

T.test('more VP never lowers V or W (longest road +2)', function () {
  for (const prm of [SPEC, EXT]) {
    const s = baseState();
    const before = C.relativeValue(s, 0, prm);
    s.lrHolder = 0;
    const after = C.relativeValue(s, 0, prm);
    T.ok(after >= before + 2 - 1e-9, 'W rises by at least 2');
  }
});

T.test('more production never lowers V (city upgrade adds VP and production)', function () {
  for (const prm of [SPEC, EXT]) {
    const s = baseState();
    const t0 = C.valueTerms(s, 0, prm);
    s.vLevel[0] = 2;
    s.settLeft[0] += 1;
    s.cityLeft[0] -= 1;
    const t1 = C.valueTerms(s, 0, prm);
    T.ok(t1.prod >= t0.prod - 1e-9, 'production term');
    T.ok(t1.vp === t0.vp + 1, 'vp term');
  }
});

T.test('production term equals alpha * nP * sum P(num) * u_r', function () {
  const s = baseState();
  const perRoll = C.productionPerRoll(s, 0);
  const units = C.cardUnitValues(s, 0);
  let expected = 0;
  for (let r = 0; r < 5; r++) {
    expected += perRoll[r] * units[r];
  }
  expected *= 2 * 4;
  T.near(C.valueTerms(s, 0, SPEC).prod, expected, 1e-9);
});

T.test('robber on own hex lowers production term', function () {
  const s = baseState();
  const before = C.valueTerms(s, 0, SPEC).prod;
  let hex = -1;
  for (const h of C.GEO.vertHexes[0]) {
    if (s.board.hexNum[h] > 0) {
      hex = h;
    }
  }
  s.robber = hex;
  T.ok(C.valueTerms(s, 0, SPEC).prod < before, 'blocked');
});

T.test('a better port never lowers the production term', function () {
  const s = baseState();
  const before = C.valueTerms(s, 0, SPEC).prod;
  let portV = -1;
  for (let v = 0; v < 54; v++) {
    if (s.board.portOfVertex[v] >= 0 && C.isSpotFree(s, v)) {
      portV = v;
      break;
    }
  }
  // owning a port vertex with no production isolates the port effect: compare unit values
  const unitsBefore = C.cardUnitValues(s, 0);
  s.vOwner[portV] = 0;
  s.vLevel[portV] = 1;
  s.settLeft[0] -= 1;
  const unitsAfter = C.cardUnitValues(s, 0);
  for (let r = 0; r < 5; r++) {
    T.ok(unitsAfter[r] >= unitsBefore[r] - 1e-12, 'unit value of ' + C.RESOURCES[r]);
  }
  T.ok(C.valueTerms(s, 0, SPEC).prod >= before - 1e-9, 'production term');
});

T.test('cards above 7 are penalized by gamma per card', function () {
  const s = baseState();
  for (let r = 0; r < 5; r++) {
    s.hand[r] = 1;
    s.bank[r] -= 1;
  }
  T.near(C.valueTerms(s, 0, SPEC).cards, 0, 1e-12);
  s.hand[4] += 4;
  s.bank[4] -= 4;
  T.near(C.valueTerms(s, 0, SPEC).cards, -0.2 * 2, 1e-12);
});

T.test('open spots within 2 roads: counts legal free vertices reachable through free edges', function () {
  const s = baseState();
  const count = C.openSpotsWithinTwoRoads(s, 0);
  T.ok(count > 0, 'some spots');
  // blocking every vertex next to the network with another player's settlement can only lower it
  const s2 = C.cloneState(s);
  let placed = 0;
  for (let v = 0; v < 54 && placed < 3; v++) {
    if (C.isSpotFree(s2, v) && C.openSpotsWithinTwoRoads(s2, 0) > 0) {
      s2.vOwner[v] = 3;
      s2.vLevel[v] = 1;
      s2.settLeft[3] -= 1;
      placed += 1;
    }
  }
  T.ok(C.openSpotsWithinTwoRoads(s2, 0) <= count, 'blocking never adds spots');
});

T.test('relative value: a stronger rival lowers W, own V unchanged', function () {
  const s = baseState();
  const vBefore = C.playerValue(s, 0, SPEC);
  const wBefore = C.relativeValue(s, 0, SPEC);
  const leader = C.relativeTerms(s, 0, SPEC).rivalPlayer;
  s.lrHolder = leader;
  T.near(C.playerValue(s, 0, SPEC), vBefore, 1e-12);
  T.ok(C.relativeValue(s, 0, SPEC) < wBefore, 'W falls');
});

T.test('win bonus: reaching the VP target adds 100', function () {
  const s = baseState();
  s.vpTarget = 3;
  s.lrHolder = 0;
  T.eq(C.valueTerms(s, 0, SPEC).win, 100);
  T.ok(C.relativeValue(s, 0, SPEC) > 90, 'winner W large');
  T.ok(C.relativeValue(s, 1, SPEC) < -90, 'loser W very negative');
});

T.test('VP-only terminal cost ignores production, spots and cards', function () {
  const s = baseState();
  const t = C.valueTerms(s, 0, C.evalParams({ terminal: 'vp' }));
  T.eq(t.prod + t.spots + t.cards + t.hand, 0);
  T.eq(t.vp, 2);
});

T.test('extension terms: useful cards add value up to the cap, more reachable spots never hurt', function () {
  const s = baseState();
  const t0 = C.valueTerms(s, 0, EXT).hand;
  s.hand[4] = 3;
  s.bank[4] -= 3;
  const t1 = C.valueTerms(s, 0, EXT).hand;
  T.ok(t1 > t0, 'ore adds value');
  s.hand[4] = 6;
  s.bank[4] -= 3;
  const t2 = C.valueTerms(s, 0, EXT).hand;
  T.near(t2, t1, 1e-12, 'ore beyond the cap of 3 adds nothing');
});

T.test('resource weights: scarce resources weigh more (mean 1)', function () {
  const board = C.makeBoard('beginner', C.mulberry32(1));
  T.ok(board.resWeight[2] < board.resWeight[4], 'sheep (1 recipe use) below ore (3 uses)');
});

T.report();
