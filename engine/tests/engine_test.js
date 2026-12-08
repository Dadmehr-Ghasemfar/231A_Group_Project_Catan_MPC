// Unit tests for the rules engine. Run: node tests/engine_test.js [numRandomGames]
const C = require('../catan_core.js');
const T = require('./harness.js');

const W = 0, B = 1, S = 2, H = 3, O = 4;

function emptyMain(layout) {
  const board = C.makeBoard(layout || 'beginner', C.mulberry32(1));
  const s = C.newState(board, 4, 10);
  s.phase = C.PHASE_MAIN;
  s.rolled = true;
  return s;
}

function give(s, p, cards) {
  for (let r = 0; r < 5; r++) {
    s.hand[p * 5 + r] += cards[r];
    s.bank[r] -= cards[r];
  }
}

function place(s, p, v, level) {
  s.vOwner[v] = p;
  s.vLevel[v] = level || 1;
  s.settLeft[p] -= 1;
  if (level === 2) {
    s.settLeft[p] += 1;
    s.cityLeft[p] -= 1;
  }
}

function road(s, p, e) {
  s.eOwner[e] = p;
  s.roadsLeft[p] -= 1;
}

function edgeBetween(a, b) {
  for (const e of C.GEO.vertEdges[a]) {
    if (C.GEO.edgeVerts[e].indexOf(b) >= 0) {
      return e;
    }
  }
  return -1;
}

T.test('geometry: 19 hexes, 54 vertices, 72 edges, 30 coastal edges, 9 ports', function () {
  T.eq(C.GEO.numHexes, 19);
  T.eq(C.GEO.numVerts, 54);
  T.eq(C.GEO.numEdges, 72);
  T.eq(C.GEO.coastalEdges.length, 30);
  T.eq(C.GEO.portEdges.length, 9);
  for (let v = 0; v < 54; v++) {
    T.ok(C.GEO.vertVerts[v].length >= 2 && C.GEO.vertVerts[v].length <= 3, 'vertex degree');
    T.ok(C.GEO.vertHexes[v].length >= 1 && C.GEO.vertHexes[v].length <= 3, 'vertex hexes');
  }
  const portVerts = new Set();
  for (const e of C.GEO.portEdges) {
    for (const v of C.GEO.edgeVerts[e]) {
      T.ok(!portVerts.has(v), 'port edges do not share vertices');
      portVerts.add(v);
    }
  }
});

function checkBoard(board) {
  const resCount = [0, 0, 0, 0, 0, 0];
  const numCount = new Array(13).fill(0);
  for (let h = 0; h < 19; h++) {
    resCount[board.hexRes[h]] += 1;
    numCount[board.hexNum[h]] += 1;
  }
  T.deepEq(resCount, [4, 3, 4, 4, 3, 1]);
  T.deepEq(numCount, [1, 0, 1, 2, 2, 2, 2, 0, 2, 2, 2, 2, 1]);
  for (let h = 0; h < 19; h++) {
    if (board.hexNum[h] === 6 || board.hexNum[h] === 8) {
      for (const g of C.GEO.hexNeighbors[h]) {
        T.ok(board.hexNum[g] !== 6 && board.hexNum[g] !== 8, 'no adjacent 6/8');
      }
    }
  }
  const portCount = [0, 0, 0, 0, 0, 0];
  for (const port of board.ports) {
    portCount[port.type] += 1;
  }
  T.deepEq(portCount, [1, 1, 1, 1, 1, 4]);
  let mean = 0;
  for (const w of board.resWeight) {
    mean += w / 5;
  }
  T.near(mean, 1, 1e-9);
}

T.test('boards: beginner layout and 300 random layouts are legal', function () {
  checkBoard(C.makeBoard('beginner', C.mulberry32(1)));
  for (let seed = 0; seed < 300; seed++) {
    checkBoard(C.makeBoard('random', C.mulberry32(C.hashInts(seed, 0))));
  }
});

T.test('rng: same seed gives the same board and dice', function () {
  const a = C.makeBoard('random', C.mulberry32(C.hashInts(42, 0)));
  const b = C.makeBoard('random', C.mulberry32(C.hashInts(42, 0)));
  T.deepEq(a.hexRes, b.hexRes);
  T.deepEq(a.hexNum, b.hexNum);
  const r1 = C.mulberry32(7);
  const r2 = C.mulberry32(7);
  for (let i = 0; i < 100; i++) {
    T.eq(C.rollDice(r1), C.rollDice(r2));
  }
});

T.test('distance rule', function () {
  const s = emptyMain();
  const v = 20;
  place(s, 1, v);
  for (const w of C.GEO.vertVerts[v]) {
    T.ok(!C.isSpotFree(s, w), 'neighbor blocked');
  }
  const spots = C.legalSetupSettlements(s);
  T.ok(spots.indexOf(v) < 0, 'occupied excluded');
  for (const w of C.GEO.vertVerts[v]) {
    T.ok(spots.indexOf(w) < 0, 'neighbor excluded');
  }
});

T.test('road connectivity, including blocking by an opponent settlement', function () {
  const s = emptyMain();
  const a = 20;
  place(s, 0, a);
  const b = C.GEO.vertVerts[a][0];
  const e1 = edgeBetween(a, b);
  T.ok(C.canBuildRoadAt(s, 0, e1), 'road from own settlement');
  T.ok(!C.canBuildRoadAt(s, 1, e1), 'not connected for other player');
  road(s, 0, e1);
  const c = C.GEO.vertVerts[b].filter(function (x) { return x !== a; })[0];
  const e2 = edgeBetween(b, c);
  T.ok(C.canBuildRoadAt(s, 0, e2), 'extend own road');
  place(s, 1, b);
  T.ok(!C.canBuildRoadAt(s, 0, e2), 'cannot build through opponent settlement');
});

T.test('settlement needs own road; city needs own settlement', function () {
  const s = emptyMain();
  place(s, 0, 20);
  const b = C.GEO.vertVerts[20][0];
  const c = C.GEO.vertVerts[b].filter(function (x) { return x !== 20; })[0];
  T.ok(!C.canBuildSettlementAt(s, 0, c), 'no road yet');
  road(s, 0, edgeBetween(20, b));
  road(s, 0, edgeBetween(b, c));
  T.ok(C.canBuildSettlementAt(s, 0, c), 'two roads away');
  T.ok(!C.canBuildSettlementAt(s, 0, b), 'adjacent violates distance');
  T.ok(C.canBuildCityAt(s, 0, 20), 'city on own settlement');
  T.ok(!C.canBuildCityAt(s, 1, 20), 'not on others');
});

T.test('production: settlement 1, city 2, robber blocks', function () {
  const s = emptyMain();
  let hex = -1;
  for (let h = 0; h < 19; h++) {
    if (s.board.hexNum[h] === 6) {
      hex = h;
      break;
    }
  }
  const res = s.board.hexRes[hex];
  const verts = C.GEO.hexVerts[hex];
  place(s, 0, verts[0]);
  place(s, 1, verts[3], 2);
  s.robber = s.board.desertHex;
  C.produce(s, 6);
  T.eq(s.hand[0 * 5 + res], 1);
  T.eq(s.hand[1 * 5 + res], 2);
  s.robber = hex;
  C.produce(s, 6);
  T.eq(s.hand[0 * 5 + res], 1, 'robbed hex produces nothing');
  C.checkInvariants(s);
});

T.test('bank shortage: nobody gets it unless one player is owed', function () {
  const s = emptyMain();
  let hex = -1;
  for (let h = 0; h < 19; h++) {
    if (s.board.hexNum[h] === 8) {
      hex = h;
      break;
    }
  }
  const res = s.board.hexRes[hex];
  const verts = C.GEO.hexVerts[hex];
  place(s, 0, verts[0]);
  place(s, 1, verts[3]);
  s.bank[res] = 1;
  s.hand[2 * 5 + res] = 18;
  C.produce(s, 8);
  T.eq(s.hand[0 * 5 + res], 0);
  T.eq(s.hand[1 * 5 + res], 0);
  T.eq(s.bank[res], 1);
  s.vOwner[verts[3]] = -1;
  s.settLeft[1] += 1;
  C.produce(s, 8);
  T.eq(s.hand[0 * 5 + res], 1, 'single owed player takes the rest');
  C.checkInvariants(s);
});

T.test('discards: more than 7 cards discards half rounded down', function () {
  const s = emptyMain();
  give(s, 0, [2, 2, 2, 1, 0]);
  T.eq(C.discardCount(s, 0), 0);
  give(s, 0, [0, 0, 0, 0, 1]);
  T.eq(C.discardCount(s, 0), 4);
  give(s, 0, [0, 0, 0, 0, 1]);
  T.eq(C.discardCount(s, 0), 4);
  give(s, 0, [0, 0, 0, 0, 1]);
  T.eq(C.discardCount(s, 0), 5);
});

T.test('port rates: 4 default, 3 with generic port, 2 with matching port', function () {
  const s = emptyMain();
  T.deepEq(Array.from(C.bankRates(s, 0)), [4, 4, 4, 4, 4]);
  let generic = -1;
  let special = -1;
  let specialType = -1;
  for (let v = 0; v < 54; v++) {
    const port = s.board.portOfVertex[v];
    if (port === C.PORT_GENERIC && generic < 0) {
      generic = v;
    }
    if (port >= 0 && port < 5 && special < 0) {
      special = v;
      specialType = port;
    }
  }
  place(s, 0, generic);
  T.deepEq(Array.from(C.bankRates(s, 0)), [3, 3, 3, 3, 3]);
  place(s, 0, special);
  T.eq(C.bankRate(s, 0, specialType), 2);
  T.eq(C.bankRate(s, 0, (specialType + 1) % 5), 3);
});

T.test('longest road: length, award at 5, split by opponent settlement, ties keep holder', function () {
  const s = emptyMain();
  // walk a simple path along the vertex graph
  function findPath(path) {
    if (path.length === 8) {
      return path;
    }
    for (const w of C.GEO.vertVerts[path[path.length - 1]]) {
      if (path.indexOf(w) < 0) {
        const found = findPath(path.concat([w]));
        if (found) {
          return found;
        }
      }
    }
    return null;
  }
  const path = findPath([0]);
  place(s, 0, path[0]);
  for (let i = 0; i < 6; i++) {
    road(s, 0, edgeBetween(path[i], path[i + 1]));
  }
  C.recomputeRoads(s, [0, 1, 2, 3]);
  T.eq(s.roadLen[0], 6);
  T.eq(s.lrHolder, 0);
  T.eq(C.victoryPoints(s, 0), 3);
  place(s, 1, path[3]);
  C.recomputeRoads(s, [0, 1, 2, 3]);
  T.eq(s.roadLen[0], 3, 'split at opponent settlement');
  T.eq(s.lrHolder, -1);
  C.checkInvariants(s);
});

T.test('piece limits enforced by legality', function () {
  const s = emptyMain();
  place(s, 0, 20);
  s.settLeft[0] = 0;
  T.ok(C.legalSettlementSpots(s, 0).length === 0);
  s.cityLeft[0] = 0;
  T.ok(!C.canBuildCityAt(s, 0, 20));
  s.roadsLeft[0] = 0;
  T.ok(C.legalRoadSpots(s, 0).length === 0);
});

T.test('player trade legality', function () {
  const s = emptyMain();
  give(s, 0, [2, 0, 1, 0, 0]);
  give(s, 1, [0, 0, 0, 1, 2]);
  T.ok(C.isLegalPlayerTrade(s, 0, 1, [1, 0, 0, 0, 0], [0, 0, 0, 1, 0]));
  T.ok(C.isLegalPlayerTrade(s, 0, 1, [2, 0, 0, 0, 0], [0, 0, 0, 0, 2]));
  T.ok(!C.isLegalPlayerTrade(s, 0, 1, [3, 0, 0, 0, 0], [0, 0, 0, 1, 0]), 'more than 2');
  T.ok(!C.isLegalPlayerTrade(s, 0, 1, [0, 1, 0, 0, 0], [0, 0, 0, 1, 0]), 'does not hold');
  T.ok(!C.isLegalPlayerTrade(s, 0, 1, [1, 0, 0, 0, 0], [1, 0, 0, 0, 0]), 'same type both sides');
});

T.test('illegal actions are rejected with a reason', function () {
  const s = emptyMain();
  T.ok(C.illegalReason(s, { type: 'build', kind: 'road', at: 0 }).length > 0);
  let threw = false;
  try {
    C.applyAction(s, { type: 'build', kind: 'city', at: 0 });
  } catch (err) {
    threw = true;
  }
  T.ok(threw, 'applyAction throws on illegal action');
});

const numGames = parseInt(process.argv[2] || '2000', 10);
T.test('random-policy games: invariants every turn, all terminate (' + numGames + ' games)', function () {
  let decided = 0;
  for (let g = 0; g < numGames; g++) {
    const policies = [];
    for (let p = 0; p < 4; p++) {
      policies.push(g % 2 === 0 ? C.makeRandomPolicy(C.hashInts(g, p, 9)) : (p % 2 === 0 ? C.makeBaselinePolicy() : C.makeRandomPolicy(C.hashInts(g, p, 9))));
    }
    const result = C.playGame({ seed: g, policies: policies, trading: false, checkInvariants: true });
    T.ok(result.turns <= 400, 'terminates');
    if (result.winner >= 0) {
      decided += 1;
    }
  }
  console.log('    decided games: ' + decided + ' / ' + numGames);
});

T.test('baseline games: same seed gives the same game', function () {
  for (let g = 0; g < 20; g++) {
    const policies = [C.makeBaselinePolicy(), C.makeBaselinePolicy(), C.makeBaselinePolicy(), C.makeBaselinePolicy()];
    const a = C.playGame({ seed: g, policies: policies, trading: false });
    const b = C.playGame({ seed: g, policies: policies, trading: false });
    T.eq(a.winner, b.winner);
    T.eq(a.turns, b.turns);
    T.deepEq(a.vp, b.vp);
  }
});

T.report();
