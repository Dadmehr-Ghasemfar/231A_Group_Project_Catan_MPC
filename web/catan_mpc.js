const CatanEngine = (function () {
  "use strict";
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
      a = (a + 1831565813) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashInts() {
    let h = 2166136261;
    for (let i = 0; i < arguments.length; i++) {
      let x = arguments[i] | 0;
      h = Math.imul(h ^ (x & 65535), 16777619);
      h = Math.imul(h ^ (x >>> 16), 16777619);
    }
    h ^= h >>> 13;
    h = Math.imul(h, 1540483477);
    h ^= h >>> 15;
    return h >>> 0;
  }
  function randInt(rng, n) {
    return Math.floor(rng() * n);
  }
  function shuffleInPlace(rng, array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = randInt(rng, i + 1);
      const tmp = array[i];
      array[i] = array[j];
      array[j] = tmp;
    }
    return array;
  }
  const RESOURCES = ["wood", "brick", "sheep", "wheat", "ore"];
  const WOOD = 0;
  const BRICK = 1;
  const SHEEP = 2;
  const WHEAT = 3;
  const ORE = 4;
  const DESERT = 5;
  const NUM_RES = 5;
  const BANK_START = 19;
  const COST = { road: [1, 1, 0, 0, 0], settlement: [1, 1, 1, 1, 0], city: [0, 0, 0, 2, 3] };
  const PIECE_LIMITS = { road: 15, settlement: 5, city: 4 };
  const SUM_PROB = [0, 0, 1 / 36, 2 / 36, 3 / 36, 4 / 36, 5 / 36, 6 / 36, 5 / 36, 4 / 36, 3 / 36, 2 / 36, 1 / 36];
  const PIPS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];
  const HEX_ROWS = [
    { r: -2, qs: [0, 1, 2] },
    { r: -1, qs: [-1, 0, 1, 2] },
    { r: 0, qs: [-2, -1, 0, 1, 2] },
    { r: 1, qs: [-2, -1, 0, 1] },
    { r: 2, qs: [-2, -1, 0] },
  ];
  function buildGeometry() {
    const hexes = [];
    for (const row of HEX_ROWS) {
      for (const q of row.qs) {
        hexes.push({ q: q, r: row.r });
      }
    }
    const sqrt3 = Math.sqrt(3);
    const hexCenter = [];
    for (const h of hexes) {
      hexCenter.push([sqrt3 * (h.q + h.r / 2), 1.5 * h.r]);
    }
    const vertexPos = [];
    const vertexKey = new Map();
    const hexVerts = [];
    for (let h = 0; h < hexes.length; h++) {
      const corners = [];
      for (let k = 0; k < 6; k++) {
        const angle = (Math.PI / 180) * (60 * k - 90);
        const x = hexCenter[h][0] + Math.cos(angle);
        const y = hexCenter[h][1] + Math.sin(angle);
        const key = Math.round(x * 1e3) + "," + Math.round(y * 1e3);
        if (!vertexKey.has(key)) {
          vertexKey.set(key, vertexPos.length);
          vertexPos.push([x, y]);
        }
        corners.push(vertexKey.get(key));
      }
      hexVerts.push(corners);
    }
    const numVerts = vertexPos.length;
    const edgeVerts = [];
    const edgeKey = new Map();
    const hexEdges = [];
    for (let h = 0; h < hexes.length; h++) {
      const edgesOfHex = [];
      for (let k = 0; k < 6; k++) {
        const a = hexVerts[h][k];
        const b = hexVerts[h][(k + 1) % 6];
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const key = lo + "-" + hi;
        if (!edgeKey.has(key)) {
          edgeKey.set(key, edgeVerts.length);
          edgeVerts.push([lo, hi]);
        }
        edgesOfHex.push(edgeKey.get(key));
      }
      hexEdges.push(edgesOfHex);
    }
    const numEdges = edgeVerts.length;
    const vertHexes = [];
    const vertVerts = [];
    const vertEdges = [];
    for (let v = 0; v < numVerts; v++) {
      vertHexes.push([]);
      vertVerts.push([]);
      vertEdges.push([]);
    }
    for (let h = 0; h < hexes.length; h++) {
      for (const v of hexVerts[h]) {
        vertHexes[v].push(h);
      }
    }
    for (let e = 0; e < numEdges; e++) {
      const a = edgeVerts[e][0];
      const b = edgeVerts[e][1];
      vertVerts[a].push(b);
      vertVerts[b].push(a);
      vertEdges[a].push(e);
      vertEdges[b].push(e);
    }
    const hexNeighbors = [];
    for (let h = 0; h < hexes.length; h++) {
      const list = [];
      for (let g = 0; g < hexes.length; g++) {
        if (g === h) {
          continue;
        }
        const dq = hexes[g].q - hexes[h].q;
        const dr = hexes[g].r - hexes[h].r;
        const ds = -dq - dr;
        if (Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds)) === 1) {
          list.push(g);
        }
      }
      hexNeighbors.push(list);
    }
    const edgeHexCount = new Array(numEdges).fill(0);
    for (let h = 0; h < hexes.length; h++) {
      for (const e of hexEdges[h]) {
        edgeHexCount[e] += 1;
      }
    }
    const coastal = [];
    for (let e = 0; e < numEdges; e++) {
      if (edgeHexCount[e] === 1) {
        const a = vertexPos[edgeVerts[e][0]];
        const b = vertexPos[edgeVerts[e][1]];
        const mx = (a[0] + b[0]) / 2;
        const my = (a[1] + b[1]) / 2;
        coastal.push({ edge: e, angle: Math.atan2(my, mx) });
      }
    }
    coastal.sort(function (p, q) {
      return p.angle - q.angle;
    });
    const portSlotOffsets = [0, 3, 7, 10, 13, 17, 20, 23, 27];
    const portEdges = [];
    for (const offset of portSlotOffsets) {
      portEdges.push(coastal[offset].edge);
    }
    return {
      numHexes: hexes.length,
      hexes: hexes,
      hexCenter: hexCenter,
      numVerts: numVerts,
      numEdges: numEdges,
      vertexPos: vertexPos,
      hexVerts: hexVerts,
      hexEdges: hexEdges,
      edgeVerts: edgeVerts,
      vertHexes: vertHexes,
      vertVerts: vertVerts,
      vertEdges: vertEdges,
      hexNeighbors: hexNeighbors,
      coastalEdges: coastal.map(function (c) {
        return c.edge;
      }),
      portEdges: portEdges,
    };
  }
  const GEO = buildGeometry();
  const PORT_GENERIC = 5;
  const PORT_TYPES = [PORT_GENERIC, PORT_GENERIC, PORT_GENERIC, PORT_GENERIC, WOOD, BRICK, SHEEP, WHEAT, ORE];
  const BEGINNER_RES = [ORE, SHEEP, WOOD, WHEAT, BRICK, SHEEP, BRICK, WHEAT, WOOD, DESERT, WOOD, ORE, WOOD, ORE, WHEAT, SHEEP, BRICK, WHEAT, SHEEP];
  const BEGINNER_NUM = [10, 2, 9, 12, 6, 4, 10, 9, 11, 0, 3, 8, 8, 3, 4, 5, 5, 6, 11];
  const BEGINNER_PORTS = [PORT_GENERIC, ORE, PORT_GENERIC, WHEAT, PORT_GENERIC, BRICK, PORT_GENERIC, WOOD, SHEEP];
  function hotNumbersAdjacent(hexNum) {
    for (let h = 0; h < GEO.numHexes; h++) {
      const hot = hexNum[h] === 6 || hexNum[h] === 8;
      if (!hot) {
        continue;
      }
      for (const g of GEO.hexNeighbors[h]) {
        if (hexNum[g] === 6 || hexNum[g] === 8) {
          return true;
        }
      }
    }
    return false;
  }
  function finishLayout(hexRes, hexNum, portTypes) {
    const portOfVertex = new Int8Array(GEO.numVerts).fill(-1);
    const ports = [];
    for (let i = 0; i < GEO.portEdges.length; i++) {
      const e = GEO.portEdges[i];
      const type = portTypes[i];
      ports.push({ edge: e, type: type });
      for (const v of GEO.edgeVerts[e]) {
        portOfVertex[v] = type;
      }
    }
    let desertHex = -1;
    for (let h = 0; h < GEO.numHexes; h++) {
      if (hexRes[h] === DESERT) {
        desertHex = h;
      }
    }
    const hexesByNumber = [];
    for (let n = 0; n <= 12; n++) {
      hexesByNumber.push([]);
    }
    for (let h = 0; h < GEO.numHexes; h++) {
      if (hexNum[h] > 0) {
        hexesByNumber[hexNum[h]].push(h);
      }
    }
    const recipeCount = [0, 0, 0, 0, 0];
    for (const name of ["road", "settlement", "city"]) {
      for (let r = 0; r < NUM_RES; r++) {
        recipeCount[r] += COST[name][r];
      }
    }
    const pipsOfRes = [0, 0, 0, 0, 0];
    for (let h = 0; h < GEO.numHexes; h++) {
      if (hexRes[h] !== DESERT) {
        pipsOfRes[hexRes[h]] += PIPS[hexNum[h]];
      }
    }
    const rawWeight = [];
    for (let r = 0; r < NUM_RES; r++) {
      rawWeight.push(recipeCount[r] / pipsOfRes[r]);
    }
    let meanWeight = 0;
    for (let r = 0; r < NUM_RES; r++) {
      meanWeight += rawWeight[r] / NUM_RES;
    }
    const resWeight = rawWeight.map(function (w) {
      return w / meanWeight;
    });
    return { hexRes: hexRes, hexNum: hexNum, ports: ports, portOfVertex: portOfVertex, desertHex: desertHex, hexesByNumber: hexesByNumber, resWeight: resWeight, pipsOfRes: pipsOfRes };
  }
  function makeBoard(layout, rng) {
    if (layout === "beginner") {
      return finishLayout(BEGINNER_RES.slice(), BEGINNER_NUM.slice(), BEGINNER_PORTS.slice());
    }
    const resPool = [WOOD, WOOD, WOOD, WOOD, SHEEP, SHEEP, SHEEP, SHEEP, WHEAT, WHEAT, WHEAT, WHEAT, BRICK, BRICK, BRICK, ORE, ORE, ORE, DESERT];
    const numPool = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
    for (let attempt = 0; attempt < 1e4; attempt++) {
      const hexRes = shuffleInPlace(rng, resPool.slice());
      const numbers = shuffleInPlace(rng, numPool.slice());
      const hexNum = [];
      let next = 0;
      for (let h = 0; h < GEO.numHexes; h++) {
        if (hexRes[h] === DESERT) {
          hexNum.push(0);
        } else {
          hexNum.push(numbers[next]);
          next += 1;
        }
      }
      if (!hotNumbersAdjacent(hexNum)) {
        const portTypes = shuffleInPlace(rng, PORT_TYPES.slice());
        return finishLayout(hexRes, hexNum, portTypes);
      }
    }
    throw new Error("could not build a legal board");
  }
  const PHASE_SETUP = 0;
  const PHASE_MAIN = 1;
  const PHASE_OVER = 2;
  const MAX_TURNS_DEFAULT = 400;
  const DISCARD_LIMIT = 7;
  function newState(board, numPlayers, vpTarget, firstPlayer) {
    const first = firstPlayer || 0;
    const s = { board: board, nP: numPlayers, vpTarget: vpTarget, first: first, phase: PHASE_SETUP, setupStep: 0, setupNeedsRoad: false, lastSetupVertex: -1, cur: first, turn: 0, rolled: false, robber: board.desertHex, vOwner: new Int8Array(GEO.numVerts).fill(-1), vLevel: new Int8Array(GEO.numVerts), eOwner: new Int8Array(GEO.numEdges).fill(-1), hand: new Float64Array(numPlayers * NUM_RES), bank: new Float64Array(NUM_RES).fill(BANK_START), roadsLeft: new Int8Array(numPlayers).fill(PIECE_LIMITS.road), settLeft: new Int8Array(numPlayers).fill(PIECE_LIMITS.settlement), cityLeft: new Int8Array(numPlayers).fill(PIECE_LIMITS.city), roadLen: new Int8Array(numPlayers), lrHolder: -1, winner: -1, lastRoll: 0, tradesThisTurn: 0 };
    return s;
  }
  function cloneState(s) {
    return { board: s.board, nP: s.nP, vpTarget: s.vpTarget, first: s.first, phase: s.phase, setupStep: s.setupStep, setupNeedsRoad: s.setupNeedsRoad, lastSetupVertex: s.lastSetupVertex, cur: s.cur, turn: s.turn, rolled: s.rolled, robber: s.robber, vOwner: s.vOwner.slice(), vLevel: s.vLevel.slice(), eOwner: s.eOwner.slice(), hand: s.hand.slice(), bank: s.bank.slice(), roadsLeft: s.roadsLeft.slice(), settLeft: s.settLeft.slice(), cityLeft: s.cityLeft.slice(), roadLen: s.roadLen.slice(), lrHolder: s.lrHolder, winner: s.winner, lastRoll: s.lastRoll, tradesThisTurn: s.tradesThisTurn };
  }
  function stateKey(s) {
    let key = s.cur + "|" + s.robber + "|" + s.phase + "|" + s.lrHolder + "|";
    for (let i = 0; i < s.hand.length; i++) {
      key += Math.round(s.hand[i] * 1e3) + ",";
    }
    key += "|";
    for (let v = 0; v < GEO.numVerts; v++) {
      if (s.vOwner[v] >= 0) {
        key += v + ":" + s.vOwner[v] + ":" + s.vLevel[v] + ",";
      }
    }
    key += "|";
    for (let e = 0; e < GEO.numEdges; e++) {
      if (s.eOwner[e] >= 0) {
        key += e + ":" + s.eOwner[e] + ",";
      }
    }
    return key;
  }
  function handTotal(s, p) {
    let total = 0;
    for (let r = 0; r < NUM_RES; r++) {
      total += s.hand[p * NUM_RES + r];
    }
    return total;
  }
  function handOf(s, p) {
    return Array.from(s.hand.subarray(p * NUM_RES, p * NUM_RES + NUM_RES));
  }
  function setupOrder(numPlayers, first) {
    const f = first || 0;
    const order = [];
    for (let k = 0; k < numPlayers; k++) {
      order.push((f + k) % numPlayers);
    }
    for (let k = numPlayers - 1; k >= 0; k--) {
      order.push((f + k) % numPlayers);
    }
    return order;
  }
  function victoryPoints(s, p) {
    const settlements = PIECE_LIMITS.settlement - s.settLeft[p];
    const cities = PIECE_LIMITS.city - s.cityLeft[p];
    let vp = settlements + 2 * cities;
    if (s.lrHolder === p) {
      vp += 2;
    }
    return vp;
  }
  function isSpotFree(s, v) {
    if (s.vOwner[v] !== -1) {
      return false;
    }
    for (const w of GEO.vertVerts[v]) {
      if (s.vOwner[w] !== -1) {
        return false;
      }
    }
    return true;
  }
  function touchesOwnRoad(s, p, v) {
    for (const e of GEO.vertEdges[v]) {
      if (s.eOwner[e] === p) {
        return true;
      }
    }
    return false;
  }
  function canBuildSettlementAt(s, p, v) {
    if (s.settLeft[p] <= 0) {
      return false;
    }
    return isSpotFree(s, v) && touchesOwnRoad(s, p, v);
  }
  function canBuildCityAt(s, p, v) {
    if (s.cityLeft[p] <= 0) {
      return false;
    }
    return s.vOwner[v] === p && s.vLevel[v] === 1;
  }
  function roadEndpointConnects(s, p, v, viaEdge) {
    if (s.vOwner[v] === p) {
      return true;
    }
    if (s.vOwner[v] !== -1) {
      return false;
    }
    for (const e of GEO.vertEdges[v]) {
      if (e !== viaEdge && s.eOwner[e] === p) {
        return true;
      }
    }
    return false;
  }
  function canBuildRoadAt(s, p, e) {
    if (s.roadsLeft[p] <= 0) {
      return false;
    }
    if (s.eOwner[e] !== -1) {
      return false;
    }
    const a = GEO.edgeVerts[e][0];
    const b = GEO.edgeVerts[e][1];
    return roadEndpointConnects(s, p, a, e) || roadEndpointConnects(s, p, b, e);
  }
  function hasResources(s, p, cost) {
    for (let r = 0; r < NUM_RES; r++) {
      if (s.hand[p * NUM_RES + r] < cost[r] - 1e-9) {
        return false;
      }
    }
    return true;
  }
  function payToBank(s, p, cost) {
    for (let r = 0; r < NUM_RES; r++) {
      s.hand[p * NUM_RES + r] -= cost[r];
      s.bank[r] += cost[r];
    }
  }
  function legalSettlementSpots(s, p) {
    const list = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (canBuildSettlementAt(s, p, v)) {
        list.push(v);
      }
    }
    return list;
  }
  function legalRoadSpots(s, p) {
    const list = [];
    for (let e = 0; e < GEO.numEdges; e++) {
      if (canBuildRoadAt(s, p, e)) {
        list.push(e);
      }
    }
    return list;
  }
  function legalCitySpots(s, p) {
    const list = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (canBuildCityAt(s, p, v)) {
        list.push(v);
      }
    }
    return list;
  }
  function legalSetupSettlements(s) {
    const list = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (isSpotFree(s, v)) {
        list.push(v);
      }
    }
    return list;
  }
  function legalSetupRoads(s) {
    const list = [];
    for (const e of GEO.vertEdges[s.lastSetupVertex]) {
      if (s.eOwner[e] === -1) {
        list.push(e);
      }
    }
    return list;
  }
  function longestRoadFor(s, p) {
    const ownEdges = [];
    for (let e = 0; e < GEO.numEdges; e++) {
      if (s.eOwner[e] === p) {
        ownEdges.push(e);
      }
    }
    if (ownEdges.length === 0) {
      return 0;
    }
    const used = new Uint8Array(GEO.numEdges);
    let best = 0;
    function walk(v, length) {
      if (length > best) {
        best = length;
      }
      const blocked = length > 0 && s.vOwner[v] !== -1 && s.vOwner[v] !== p;
      if (blocked) {
        return;
      }
      for (const e of GEO.vertEdges[v]) {
        if (s.eOwner[e] !== p || used[e]) {
          continue;
        }
        used[e] = 1;
        const a = GEO.edgeVerts[e][0];
        const next = a === v ? GEO.edgeVerts[e][1] : a;
        walk(next, length + 1);
        used[e] = 0;
      }
    }
    const starts = new Set();
    for (const e of ownEdges) {
      starts.add(GEO.edgeVerts[e][0]);
      starts.add(GEO.edgeVerts[e][1]);
    }
    for (const v of starts) {
      walk(v, 0);
    }
    return best;
  }
  function updateLongestRoadHolder(s) {
    let maxLen = 0;
    for (let p = 0; p < s.nP; p++) {
      if (s.roadLen[p] > maxLen) {
        maxLen = s.roadLen[p];
      }
    }
    if (maxLen < 5) {
      s.lrHolder = -1;
      return;
    }
    if (s.lrHolder >= 0 && s.roadLen[s.lrHolder] === maxLen) {
      return;
    }
    const leaders = [];
    for (let p = 0; p < s.nP; p++) {
      if (s.roadLen[p] === maxLen) {
        leaders.push(p);
      }
    }
    if (leaders.length === 1) {
      s.lrHolder = leaders[0];
    } else {
      s.lrHolder = -1;
    }
  }
  function recomputeRoads(s, players) {
    for (const p of players) {
      s.roadLen[p] = longestRoadFor(s, p);
    }
    updateLongestRoadHolder(s);
  }
  function allPlayers(s) {
    const list = [];
    for (let p = 0; p < s.nP; p++) {
      list.push(p);
    }
    return list;
  }
  function checkWinner(s) {
    if (s.phase !== PHASE_MAIN) {
      return;
    }
    if (victoryPoints(s, s.cur) >= s.vpTarget) {
      s.winner = s.cur;
      s.phase = PHASE_OVER;
    }
  }
  function doSetupSettlement(s, v) {
    const p = s.cur;
    s.vOwner[v] = p;
    s.vLevel[v] = 1;
    s.settLeft[p] -= 1;
    s.lastSetupVertex = v;
    s.setupNeedsRoad = true;
    if (s.setupStep >= s.nP) {
      for (const h of GEO.vertHexes[v]) {
        const r = s.board.hexRes[h];
        if (r !== DESERT && s.bank[r] >= 1) {
          s.hand[p * NUM_RES + r] += 1;
          s.bank[r] -= 1;
        }
      }
    }
  }
  function doSetupRoad(s, e) {
    const p = s.cur;
    s.eOwner[e] = p;
    s.roadsLeft[p] -= 1;
    s.setupNeedsRoad = false;
    recomputeRoads(s, [p]);
    s.setupStep += 1;
    const order = setupOrder(s.nP, s.first);
    if (s.setupStep >= order.length) {
      s.phase = PHASE_MAIN;
      s.cur = s.first;
      s.rolled = false;
      s.turn = 0;
      recomputeRoads(s, allPlayers(s));
    } else {
      s.cur = order[s.setupStep];
    }
  }
  function doBuild(s, kind, at) {
    const p = s.cur;
    if (kind === "road") {
      payToBank(s, p, COST.road);
      s.eOwner[at] = p;
      s.roadsLeft[p] -= 1;
      recomputeRoads(s, [p]);
    } else if (kind === "settlement") {
      payToBank(s, p, COST.settlement);
      s.vOwner[at] = p;
      s.vLevel[at] = 1;
      s.settLeft[p] -= 1;
      const affected = [];
      for (let q = 0; q < s.nP; q++) {
        if (q !== p && s.roadLen[q] >= 2) {
          affected.push(q);
        }
      }
      if (affected.length > 0) {
        recomputeRoads(s, affected);
      }
    } else if (kind === "city") {
      payToBank(s, p, COST.city);
      s.vLevel[at] = 2;
      s.cityLeft[p] -= 1;
      s.settLeft[p] += 1;
    }
    checkWinner(s);
  }
  function bankRate(s, p, r) {
    let rate = 4;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (s.vOwner[v] !== p) {
        continue;
      }
      const port = s.board.portOfVertex[v];
      if (port === r) {
        return 2;
      }
      if (port === PORT_GENERIC) {
        rate = 3;
      }
    }
    return rate;
  }
  function bankRates(s, p) {
    const rates = [4, 4, 4, 4, 4];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (s.vOwner[v] !== p) {
        continue;
      }
      const port = s.board.portOfVertex[v];
      if (port === PORT_GENERIC) {
        for (let r = 0; r < NUM_RES; r++) {
          if (rates[r] > 3) {
            rates[r] = 3;
          }
        }
      } else if (port >= 0) {
        rates[port] = 2;
      }
    }
    return rates;
  }
  function canBankTrade(s, p, give, get, rate) {
    if (give === get) {
      return false;
    }
    return s.hand[p * NUM_RES + give] >= rate - 1e-9 && s.bank[get] >= 1 - 1e-9;
  }
  function doBankTrade(s, p, give, get, rate) {
    s.hand[p * NUM_RES + give] -= rate;
    s.bank[give] += rate;
    s.hand[p * NUM_RES + get] += 1;
    s.bank[get] -= 1;
  }
  function isLegalPlayerTrade(s, from, to, give, get) {
    if (from === to) {
      return false;
    }
    let giveCount = 0;
    let getCount = 0;
    for (let r = 0; r < NUM_RES; r++) {
      if (give[r] < 0 || get[r] < 0) {
        return false;
      }
      if (give[r] > 0 && get[r] > 0) {
        return false;
      }
      if (s.hand[from * NUM_RES + r] < give[r] - 1e-9) {
        return false;
      }
      if (s.hand[to * NUM_RES + r] < get[r] - 1e-9) {
        return false;
      }
      giveCount += give[r];
      getCount += get[r];
    }
    return giveCount >= 1 && giveCount <= 2 && getCount >= 1 && getCount <= 2;
  }
  function doPlayerTrade(s, from, to, give, get) {
    for (let r = 0; r < NUM_RES; r++) {
      s.hand[from * NUM_RES + r] += get[r] - give[r];
      s.hand[to * NUM_RES + r] += give[r] - get[r];
    }
    s.tradesThisTurn += 1;
  }
  function produce(s, sum) {
    const owed = new Float64Array(s.nP * NUM_RES);
    for (const h of s.board.hexesByNumber[sum]) {
      if (h === s.robber) {
        continue;
      }
      const r = s.board.hexRes[h];
      for (const v of GEO.hexVerts[h]) {
        const owner = s.vOwner[v];
        if (owner >= 0) {
          owed[owner * NUM_RES + r] += s.vLevel[v];
        }
      }
    }
    for (let r = 0; r < NUM_RES; r++) {
      let total = 0;
      let playersOwed = 0;
      let onlyPlayer = -1;
      for (let p = 0; p < s.nP; p++) {
        const amount = owed[p * NUM_RES + r];
        if (amount > 0) {
          total += amount;
          playersOwed += 1;
          onlyPlayer = p;
        }
      }
      if (total === 0) {
        continue;
      }
      if (total <= s.bank[r]) {
        for (let p = 0; p < s.nP; p++) {
          s.hand[p * NUM_RES + r] += owed[p * NUM_RES + r];
        }
        s.bank[r] -= total;
      } else if (playersOwed === 1) {
        s.hand[onlyPlayer * NUM_RES + r] += s.bank[r];
        s.bank[r] = 0;
      }
    }
  }
  function produceExpected(s, onlyPlayer) {
    const owed = new Float64Array(s.nP * NUM_RES);
    for (let h = 0; h < GEO.numHexes; h++) {
      const num = s.board.hexNum[h];
      if (num === 0 || h === s.robber) {
        continue;
      }
      const r = s.board.hexRes[h];
      const prob = SUM_PROB[num];
      for (const v of GEO.hexVerts[h]) {
        const owner = s.vOwner[v];
        if (owner < 0) {
          continue;
        }
        if (onlyPlayer !== undefined && onlyPlayer !== owner) {
          continue;
        }
        owed[owner * NUM_RES + r] += prob * s.vLevel[v];
      }
    }
    for (let r = 0; r < NUM_RES; r++) {
      let total = 0;
      for (let p = 0; p < s.nP; p++) {
        total += owed[p * NUM_RES + r];
      }
      if (total <= 0) {
        continue;
      }
      const scale = total <= s.bank[r] ? 1 : s.bank[r] / total;
      for (let p = 0; p < s.nP; p++) {
        const amount = owed[p * NUM_RES + r] * scale;
        s.hand[p * NUM_RES + r] += amount;
        s.bank[r] -= amount;
      }
    }
  }
  function discardCount(s, p) {
    const total = Math.round(handTotal(s, p));
    if (total > DISCARD_LIMIT) {
      return Math.floor(total / 2);
    }
    return 0;
  }
  function doDiscard(s, p, cards) {
    for (let r = 0; r < NUM_RES; r++) {
      s.hand[p * NUM_RES + r] -= cards[r];
      s.bank[r] += cards[r];
    }
  }
  function robberVictims(s, hex, roller) {
    const victims = [];
    for (const v of GEO.hexVerts[hex]) {
      const owner = s.vOwner[v];
      if (owner >= 0 && owner !== roller && victims.indexOf(owner) < 0 && handTotal(s, owner) >= 1 - 1e-9) {
        victims.push(owner);
      }
    }
    victims.sort(function (a, b) {
      return a - b;
    });
    return victims;
  }
  function doRobber(s, hex, victim, stolenRes) {
    s.robber = hex;
    if (victim >= 0 && stolenRes >= 0) {
      s.hand[victim * NUM_RES + stolenRes] -= 1;
      s.hand[s.cur * NUM_RES + stolenRes] += 1;
    }
  }
  function doEndTurn(s) {
    s.cur = (s.cur + 1) % s.nP;
    s.turn += 1;
    s.rolled = false;
    s.tradesThisTurn = 0;
    checkWinner(s);
  }
  function legalActions(s) {
    const actions = [];
    if (s.phase === PHASE_SETUP) {
      if (s.setupNeedsRoad) {
        for (const e of legalSetupRoads(s)) {
          actions.push({ type: "setupRoad", e: e });
        }
      } else {
        for (const v of legalSetupSettlements(s)) {
          actions.push({ type: "setupSettlement", v: v });
        }
      }
      return actions;
    }
    if (s.phase !== PHASE_MAIN) {
      return actions;
    }
    if (!s.rolled) {
      actions.push({ type: "roll" });
      return actions;
    }
    const p = s.cur;
    if (hasResources(s, p, COST.city)) {
      for (const v of legalCitySpots(s, p)) {
        actions.push({ type: "build", kind: "city", at: v });
      }
    }
    if (hasResources(s, p, COST.settlement)) {
      for (const v of legalSettlementSpots(s, p)) {
        actions.push({ type: "build", kind: "settlement", at: v });
      }
    }
    if (hasResources(s, p, COST.road)) {
      for (const e of legalRoadSpots(s, p)) {
        actions.push({ type: "build", kind: "road", at: e });
      }
    }
    const rates = bankRates(s, p);
    for (let give = 0; give < NUM_RES; give++) {
      for (let get = 0; get < NUM_RES; get++) {
        if (canBankTrade(s, p, give, get, rates[give])) {
          actions.push({ type: "bank", give: give, get: get });
        }
      }
    }
    actions.push({ type: "end" });
    return actions;
  }
  function illegalReason(s, a) {
    const p = s.cur;
    if (s.phase === PHASE_OVER) {
      return "The game is over.";
    }
    if (a.type === "setupSettlement") {
      if (s.phase !== PHASE_SETUP || s.setupNeedsRoad) {
        return "Place a road next to your settlement first.";
      }
      if (s.vOwner[a.v] !== -1) {
        return "That spot is taken.";
      }
      if (!isSpotFree(s, a.v)) {
        return "Too close to another settlement (distance rule).";
      }
      return "";
    }
    if (a.type === "setupRoad") {
      if (s.phase !== PHASE_SETUP || !s.setupNeedsRoad) {
        return "Place a settlement first.";
      }
      if (legalSetupRoads(s).indexOf(a.e) < 0) {
        return "The road must touch the settlement you just placed.";
      }
      return "";
    }
    if (s.phase !== PHASE_MAIN) {
      return "Finish the setup first.";
    }
    if (a.type === "roll") {
      return s.rolled ? "You already rolled." : "";
    }
    if (!s.rolled) {
      return "Roll the dice first.";
    }
    if (a.type === "end") {
      return "";
    }
    if (a.type === "build") {
      const cost = COST[a.kind];
      if (a.kind === "road") {
        if (s.roadsLeft[p] <= 0) {
          return "No roads left (limit 15).";
        }
        if (s.eOwner[a.at] !== -1) {
          return "That edge already has a road.";
        }
        if (!canBuildRoadAt(s, p, a.at)) {
          return "A road must connect to your road or building.";
        }
      } else if (a.kind === "settlement") {
        if (s.settLeft[p] <= 0) {
          return "No settlements left (limit 5).";
        }
        if (s.vOwner[a.at] !== -1) {
          return "That spot is taken.";
        }
        if (!isSpotFree(s, a.at)) {
          return "Too close to another settlement (distance rule).";
        }
        if (!touchesOwnRoad(s, p, a.at)) {
          return "A settlement must touch one of your roads.";
        }
      } else if (a.kind === "city") {
        if (s.cityLeft[p] <= 0) {
          return "No cities left (limit 4).";
        }
        if (!canBuildCityAt(s, p, a.at)) {
          return "A city must replace one of your settlements.";
        }
      }
      if (!hasResources(s, p, cost)) {
        return "Not enough resources.";
      }
      return "";
    }
    if (a.type === "bank") {
      const rate = bankRate(s, p, a.give);
      if (a.give === a.get) {
        return "Pick two different resources.";
      }
      if (s.hand[p * NUM_RES + a.give] < rate - 1e-9) {
        return "You need " + rate + " " + RESOURCES[a.give] + " for this trade.";
      }
      if (s.bank[a.get] < 1) {
        return "The bank has no " + RESOURCES[a.get] + " left.";
      }
      return "";
    }
    if (a.type === "trade") {
      if (s.tradesThisTurn >= 3) {
        return "At most 3 player trades per turn.";
      }
      if (a.from !== p) {
        return "Only the active player can propose trades.";
      }
      if (!isLegalPlayerTrade(s, a.from, a.to, a.give, a.get)) {
        return "Illegal trade: 1-2 cards each way, different resources, both sides must hold them.";
      }
      return "";
    }
    return "Unknown action.";
  }
  function doAction(s, a, check) {
    if (check) {
      const reason = illegalReason(s, a);
      if (reason !== "") {
        throw new Error("Illegal action " + JSON.stringify(a) + ": " + reason);
      }
    }
    const p = s.cur;
    if (a.type === "setupSettlement") {
      doSetupSettlement(s, a.v);
    } else if (a.type === "setupRoad") {
      doSetupRoad(s, a.e);
    } else if (a.type === "build") {
      doBuild(s, a.kind, a.at);
    } else if (a.type === "bank") {
      doBankTrade(s, p, a.give, a.get, bankRate(s, p, a.give));
    } else if (a.type === "trade") {
      doPlayerTrade(s, a.from, a.to, a.give, a.get);
    } else if (a.type === "end") {
      doEndTurn(s);
    } else if (a.type === "rollResult") {
      s.rolled = true;
      s.lastRoll = a.sum;
      if (a.sum !== 7) {
        produce(s, a.sum);
      }
    } else if (a.type === "discard") {
      doDiscard(s, a.player, a.cards);
    } else if (a.type === "robber") {
      doRobber(s, a.hex, a.victim, a.stolen);
    } else {
      throw new Error("cannot apply action type " + a.type);
    }
    return s;
  }
  function applyAction(s, a) {
    return doAction(cloneState(s), a, true);
  }
  function rollDice(rng) {
    const d1 = randInt(rng, 6) + 1;
    const d2 = randInt(rng, 6) + 1;
    return d1 + d2;
  }
  function isTerminal(s) {
    return s.phase === PHASE_OVER;
  }
  function checkInvariants(s) {
    for (let r = 0; r < NUM_RES; r++) {
      let total = s.bank[r];
      if (s.bank[r] < -1e-9) {
        throw new Error("invariant: bank negative for " + RESOURCES[r]);
      }
      for (let p = 0; p < s.nP; p++) {
        const amount = s.hand[p * NUM_RES + r];
        if (amount < -1e-9) {
          throw new Error("invariant: negative hand for player " + p + " " + RESOURCES[r]);
        }
        total += amount;
      }
      if (Math.abs(total - BANK_START) > 1e-6) {
        throw new Error("invariant: " + RESOURCES[r] + " not conserved, total " + total);
      }
    }
    for (let p = 0; p < s.nP; p++) {
      let settlements = 0;
      let cities = 0;
      for (let v = 0; v < GEO.numVerts; v++) {
        if (s.vOwner[v] === p) {
          if (s.vLevel[v] === 1) {
            settlements += 1;
          } else if (s.vLevel[v] === 2) {
            cities += 1;
          } else {
            throw new Error("invariant: owned vertex with level 0");
          }
        }
      }
      let roads = 0;
      for (let e = 0; e < GEO.numEdges; e++) {
        if (s.eOwner[e] === p) {
          roads += 1;
        }
      }
      if (settlements !== PIECE_LIMITS.settlement - s.settLeft[p]) {
        throw new Error("invariant: settlement count mismatch for player " + p);
      }
      if (cities !== PIECE_LIMITS.city - s.cityLeft[p]) {
        throw new Error("invariant: city count mismatch for player " + p);
      }
      if (roads !== PIECE_LIMITS.road - s.roadsLeft[p]) {
        throw new Error("invariant: road count mismatch for player " + p);
      }
      if (s.settLeft[p] < 0 || s.cityLeft[p] < 0 || s.roadsLeft[p] < 0) {
        throw new Error("invariant: piece limit exceeded for player " + p);
      }
      const fresh = longestRoadFor(s, p);
      if (fresh !== s.roadLen[p]) {
        throw new Error("invariant: longest road stale for player " + p + " (" + s.roadLen[p] + " vs " + fresh + ")");
      }
      const vpFromBoard = settlements + 2 * cities + (s.lrHolder === p ? 2 : 0);
      if (vpFromBoard !== victoryPoints(s, p)) {
        throw new Error("invariant: VP mismatch for player " + p);
      }
    }
    for (let v = 0; v < GEO.numVerts; v++) {
      if (s.vOwner[v] < 0) {
        continue;
      }
      for (const w of GEO.vertVerts[v]) {
        if (s.vOwner[w] >= 0) {
          throw new Error("invariant: distance rule broken at vertex " + v);
        }
      }
    }
    if (s.lrHolder >= 0 && s.roadLen[s.lrHolder] < 5) {
      throw new Error("invariant: longest road holder below 5");
    }
    return true;
  }
  const EVAL_DEFAULT = { alpha: 2, beta: 0.3, gamma: 0.2, kappa: 0.3, eta: 1, winBonus: 100, terminal: "full" };
  const EVAL_PRESETS = { full: {}, spec: { kappa: 0, eta: 0 }, vp: { terminal: "vp", kappa: 0, eta: 0 } };
  function evalParams(overridesIn) {
    const params = {};
    for (const key in EVAL_DEFAULT) {
      params[key] = EVAL_DEFAULT[key];
    }
    let overrides = overridesIn;
    if (typeof overrides === "string") {
      overrides = EVAL_PRESETS[overrides];
    } else if (overrides && overrides.preset) {
      const preset = EVAL_PRESETS[overrides.preset];
      for (const key in preset) {
        params[key] = preset[key];
      }
    }
    if (overrides) {
      for (const key in overrides) {
        if (key !== "preset") {
          params[key] = overrides[key];
        }
      }
    }
    return params;
  }
  const CARD_CAP = [1, 1, 1, 2, 3];
  function handCardValue(s, p) {
    const units = cardUnitValues(s, p);
    let total = 0;
    for (let r = 0; r < NUM_RES; r++) {
      total += units[r] * Math.min(s.hand[p * NUM_RES + r], CARD_CAP[r]);
    }
    return total;
  }
  function bestReachableSpotValue(s, p) {
    if (s.settLeft[p] <= 0) {
      return 0;
    }
    const dist = new Int8Array(GEO.numVerts).fill(-1);
    const queue = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      let onNetwork = s.vOwner[v] === p;
      if (!onNetwork && s.vOwner[v] === -1) {
        onNetwork = touchesOwnRoad(s, p, v);
      }
      if (onNetwork) {
        dist[v] = 0;
        queue.push(v);
      }
    }
    let head = 0;
    while (head < queue.length) {
      const v = queue[head];
      head += 1;
      if (dist[v] >= 2 || (s.vOwner[v] !== -1 && s.vOwner[v] !== p)) {
        continue;
      }
      for (const e of GEO.vertEdges[v]) {
        if (s.eOwner[e] !== -1 && s.eOwner[e] !== p) {
          continue;
        }
        const a = GEO.edgeVerts[e][0];
        const w = a === v ? GEO.edgeVerts[e][1] : a;
        if (dist[w] === -1) {
          dist[w] = dist[v] + 1;
          queue.push(w);
        }
      }
    }
    const units = cardUnitValues(s, p);
    let best = 0;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (dist[v] < 0 || !isSpotFree(s, v)) {
        continue;
      }
      let prod = 0;
      for (const h of GEO.vertHexes[v]) {
        const num = s.board.hexNum[h];
        if (num > 0 && h !== s.robber) {
          prod += SUM_PROB[num] * units[s.board.hexRes[h]];
        }
      }
      const value = prod * s.nP * Math.pow(0.5, dist[v]);
      if (value > best) {
        best = value;
      }
    }
    return best;
  }
  function productionPerRoll(s, p) {
    const perRoll = [0, 0, 0, 0, 0];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (s.vOwner[v] !== p) {
        continue;
      }
      const level = s.vLevel[v];
      for (const h of GEO.vertHexes[v]) {
        const num = s.board.hexNum[h];
        if (num === 0 || h === s.robber) {
          continue;
        }
        perRoll[s.board.hexRes[h]] += SUM_PROB[num] * level;
      }
    }
    return perRoll;
  }
  function cardUnitValues(s, p) {
    const rates = bankRates(s, p);
    const units = [];
    for (let r = 0; r < NUM_RES; r++) {
      units.push(1 + 1 * (1 / rates[r] - 1 / 4));
    }
    return units;
  }
  function weightedProductionPerRound(s, p) {
    const perRoll = productionPerRoll(s, p);
    const units = cardUnitValues(s, p);
    let total = 0;
    for (let r = 0; r < NUM_RES; r++) {
      total += perRoll[r] * units[r];
    }
    return total * s.nP;
  }
  function openSpotsWithinTwoRoads(s, p) {
    const dist = new Int8Array(GEO.numVerts).fill(-1);
    const queue = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      let onNetwork = s.vOwner[v] === p;
      if (!onNetwork && s.vOwner[v] === -1) {
        onNetwork = touchesOwnRoad(s, p, v);
      }
      if (onNetwork) {
        dist[v] = 0;
        queue.push(v);
      }
    }
    let head = 0;
    while (head < queue.length) {
      const v = queue[head];
      head += 1;
      if (dist[v] >= 2) {
        continue;
      }
      if (s.vOwner[v] !== -1 && s.vOwner[v] !== p) {
        continue;
      }
      for (const e of GEO.vertEdges[v]) {
        if (s.eOwner[e] !== -1 && s.eOwner[e] !== p) {
          continue;
        }
        const a = GEO.edgeVerts[e][0];
        const w = a === v ? GEO.edgeVerts[e][1] : a;
        if (dist[w] === -1) {
          dist[w] = dist[v] + 1;
          queue.push(w);
        }
      }
    }
    let count = 0;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (dist[v] >= 0 && isSpotFree(s, v)) {
        count += 1;
      }
    }
    return count;
  }
  function cardsAboveLimit(s, p) {
    const total = handTotal(s, p);
    return total > DISCARD_LIMIT ? total - DISCARD_LIMIT : 0;
  }
  function hasWon(s, p) {
    return victoryPoints(s, p) >= s.vpTarget;
  }
  function valueTerms(s, p, params) {
    const prm = params || EVAL_DEFAULT;
    const vp = victoryPoints(s, p);
    const win = hasWon(s, p) ? prm.winBonus : 0;
    if (prm.terminal === "vp") {
      return { vp: vp, prod: 0, spots: 0, cards: 0, hand: 0, win: win };
    }
    return { vp: vp, prod: prm.alpha * weightedProductionPerRound(s, p), spots: prm.beta * openSpotsWithinTwoRoads(s, p), cards: -prm.gamma * cardsAboveLimit(s, p), hand: (prm.kappa > 0 ? prm.kappa * handCardValue(s, p) : 0) + (prm.eta > 0 ? prm.eta * bestReachableSpotValue(s, p) : 0), win: win };
  }
  function termsTotal(t) {
    return t.vp + t.prod + t.spots + t.cards + t.hand + t.win;
  }
  function playerValue(s, p, params) {
    return termsTotal(valueTerms(s, p, params));
  }
  function allPlayerValues(s, params) {
    const values = new Float64Array(s.nP);
    for (let p = 0; p < s.nP; p++) {
      values[p] = playerValue(s, p, params);
    }
    return values;
  }
  function relativeFromValues(values) {
    const n = values.length;
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let best = -Infinity;
      for (let j = 0; j < n; j++) {
        if (j !== i && values[j] > best) {
          best = values[j];
        }
      }
      w[i] = values[i] - best;
    }
    return w;
  }
  function relativeValues(s, params) {
    return relativeFromValues(allPlayerValues(s, params));
  }
  function relativeValue(s, p, params) {
    return relativeValues(s, params)[p];
  }
  function relativeTerms(s, p, params) {
    const own = valueTerms(s, p, params);
    let rival = -Infinity;
    let rivalPlayer = -1;
    for (let j = 0; j < s.nP; j++) {
      if (j === p) {
        continue;
      }
      const value = playerValue(s, j, params);
      if (value > rival) {
        rival = value;
        rivalPlayer = j;
      }
    }
    return { vp: own.vp, prod: own.prod, spots: own.spots, cards: own.cards, hand: own.hand, win: own.win, rival: -rival, rivalPlayer: rivalPlayer };
  }
  const TERM_NAMES = ["vp", "prod", "spots", "cards", "hand", "win", "rival"];
  function fundingTrades(s, p, cost, rates) {
    const hand = [];
    for (let r = 0; r < NUM_RES; r++) {
      hand.push(s.hand[p * NUM_RES + r]);
    }
    const bank = Array.from(s.bank);
    const trades = [];
    for (let guard = 0; guard < 10; guard++) {
      let missing = -1;
      for (let r = 0; r < NUM_RES; r++) {
        if (hand[r] < cost[r] - 1e-9) {
          missing = r;
          break;
        }
      }
      if (missing < 0) {
        return trades;
      }
      if (bank[missing] < 1 - 1e-9) {
        return null;
      }
      let bestGive = -1;
      let bestLeft = -Infinity;
      for (let r = 0; r < NUM_RES; r++) {
        if (r === missing) {
          continue;
        }
        const surplus = hand[r] - cost[r];
        if (surplus < rates[r] - 1e-9) {
          continue;
        }
        const left = surplus - rates[r];
        const better = left > bestLeft + 1e-9 || (Math.abs(left - bestLeft) <= 1e-9 && rates[r] < rates[bestGive]);
        if (better) {
          bestLeft = left;
          bestGive = r;
        }
      }
      if (bestGive < 0) {
        return null;
      }
      hand[bestGive] -= rates[bestGive];
      bank[bestGive] += rates[bestGive];
      hand[missing] += 1;
      bank[missing] -= 1;
      trades.push({ type: "bank", give: bestGive, get: missing, rate: rates[bestGive] });
    }
    return null;
  }
  function tradesTowardTarget(s, p, cost, rates) {
    const hand = [];
    for (let r = 0; r < NUM_RES; r++) {
      hand.push(s.hand[p * NUM_RES + r]);
    }
    const bank = Array.from(s.bank);
    const trades = [];
    for (let guard = 0; guard < 6; guard++) {
      let missing = -1;
      for (let r = 0; r < NUM_RES; r++) {
        if (hand[r] < cost[r] - 1e-9 && bank[r] >= 1 - 1e-9) {
          missing = r;
          break;
        }
      }
      if (missing < 0) {
        break;
      }
      let bestGive = -1;
      let bestLeft = -Infinity;
      for (let r = 0; r < NUM_RES; r++) {
        if (r === missing) {
          continue;
        }
        const surplus = hand[r] - cost[r];
        if (surplus < rates[r] - 1e-9) {
          continue;
        }
        const left = surplus - rates[r];
        if (left > bestLeft + 1e-9) {
          bestLeft = left;
          bestGive = r;
        }
      }
      if (bestGive < 0) {
        break;
      }
      hand[bestGive] -= rates[bestGive];
      bank[bestGive] += rates[bestGive];
      hand[missing] += 1;
      bank[missing] -= 1;
      trades.push({ type: "bank", give: bestGive, get: missing, rate: rates[bestGive] });
    }
    return trades;
  }
  function applyTradeList(s, p, trades) {
    for (const t of trades) {
      doBankTrade(s, p, t.give, t.get, t.rate);
    }
  }
  function buildOptions(s, p) {
    const options = [];
    const rates = bankRates(s, p);
    if (s.cityLeft[p] > 0) {
      const spots = legalCitySpots(s, p);
      if (spots.length > 0) {
        const trades = fundingTrades(s, p, COST.city, rates);
        if (trades) {
          for (const v of spots) {
            options.push({ kind: "city", at: v, trades: trades });
          }
        }
      }
    }
    if (s.settLeft[p] > 0) {
      const spots = legalSettlementSpots(s, p);
      if (spots.length > 0) {
        const trades = fundingTrades(s, p, COST.settlement, rates);
        if (trades) {
          for (const v of spots) {
            options.push({ kind: "settlement", at: v, trades: trades });
          }
        }
      }
    }
    if (s.roadsLeft[p] > 0) {
      const spots = legalRoadSpots(s, p);
      if (spots.length > 0) {
        const trades = fundingTrades(s, p, COST.road, rates);
        if (trades) {
          for (const e of spots) {
            options.push({ kind: "road", at: e, trades: trades });
          }
        }
      }
    }
    return options;
  }
  function applyBuildOption(s, p, option) {
    applyTradeList(s, p, option.trades);
    doBuild(s, option.kind, option.at);
  }
  function optionActions(option) {
    const actions = [];
    for (const t of option.trades) {
      actions.push({ type: "bank", give: t.give, get: t.get });
    }
    actions.push({ type: "build", kind: option.kind, at: option.at });
    return actions;
  }
  const PLAN_DEFAULT = { maxPlans: 8, spotsPerType: 3, maxBuilds: 4, towardTargets: true };
  function generatePlans(s, p, opts, params, scoreFn) {
    const o = opts || PLAN_DEFAULT;
    const score =
      scoreFn ||
      function (st) {
        return relativeValue(st, p, params);
      };
    const seen = new Map();
    const savePlan = { actions: [], state: s, kind: "save", score: score(s) };
    seen.set(stateKey(s), savePlan);
    const results = [savePlan];
    const towardPlans = [];
    if (o.towardTargets) {
      const rates = bankRates(s, p);
      for (const target of ["city", "settlement"]) {
        if (hasResources(s, p, COST[target])) {
          continue;
        }
        const trades = tradesTowardTarget(s, p, COST[target], rates);
        if (trades.length === 0) {
          continue;
        }
        const st = cloneState(s);
        applyTradeList(st, p, trades);
        const key = stateKey(st);
        if (seen.has(key)) {
          continue;
        }
        const actions = trades.map(function (t) {
          return { type: "bank", give: t.give, get: t.get };
        });
        const plan = { actions: actions, state: st, kind: "toward-" + target, score: score(st) };
        seen.set(key, plan);
        towardPlans.push(plan);
      }
    }
    let frontier = [savePlan];
    for (let depth = 1; depth <= o.maxBuilds; depth++) {
      const next = [];
      for (const node of frontier) {
        if (node.state.phase === PHASE_OVER) {
          continue;
        }
        const options = buildOptions(node.state, p);
        const byType = { city: [], settlement: [], road: [] };
        for (const option of options) {
          const st = cloneState(node.state);
          applyBuildOption(st, p, option);
          byType[option.kind].push({ option: option, state: st, score: score(st) });
        }
        for (const kind of ["city", "settlement", "road"]) {
          const list = byType[kind];
          list.sort(function (a, b) {
            return b.score - a.score;
          });
          const limit = Math.min(list.length, o.spotsPerType);
          for (let i = 0; i < limit; i++) {
            const item = list[i];
            const key = stateKey(item.state);
            if (seen.has(key)) {
              continue;
            }
            const plan = { actions: node.actions.concat(optionActions(item.option)), state: item.state, kind: "build", score: item.score };
            seen.set(key, plan);
            next.push(plan);
            results.push(plan);
          }
        }
      }
      next.sort(function (a, b) {
        return b.score - a.score;
      });
      frontier = next.length > o.maxPlans ? next.slice(0, o.maxPlans) : next;
      if (frontier.length === 0) {
        break;
      }
    }
    const builds = results.slice(1);
    builds.sort(function (a, b) {
      return b.score - a.score;
    });
    const kept = [savePlan];
    for (const plan of towardPlans) {
      if (kept.length < o.maxPlans) {
        kept.push(plan);
      }
    }
    for (const plan of builds) {
      if (kept.length >= o.maxPlans) {
        break;
      }
      kept.push(plan);
    }
    kept.sort(function (a, b) {
      return b.score - a.score;
    });
    return kept;
  }
  function vertexLabel(board, v) {
    const parts = [];
    for (const h of GEO.vertHexes[v]) {
      const r = board.hexRes[h];
      if (r === DESERT) {
        parts.push("desert");
      } else {
        parts.push(RESOURCES[r] + " " + board.hexNum[h]);
      }
    }
    const port = board.portOfVertex[v];
    if (port === PORT_GENERIC) {
      parts.push("3:1 port");
    } else if (port >= 0) {
      parts.push("2:1 " + RESOURCES[port] + " port");
    }
    return parts.join(", ");
  }
  function edgeLabel(board, e) {
    const a = GEO.edgeVerts[e][0];
    const b = GEO.edgeVerts[e][1];
    return "v" + a + "-v" + b;
  }
  function actionLabel(board, a, rate) {
    if (a.type === "bank") {
      const r = rate || "";
      return "trade " + r + " " + RESOURCES[a.give] + " to bank for 1 " + RESOURCES[a.get];
    }
    if (a.type === "build") {
      if (a.kind === "road") {
        return "road on " + edgeLabel(board, a.at);
      }
      return a.kind + " at v" + a.at + " (" + vertexLabel(board, a.at) + ")";
    }
    if (a.type === "trade") {
      return "trade with P" + (a.to + 1) + ": give " + cardsLabel(a.give) + ", get " + cardsLabel(a.get);
    }
    return a.type;
  }
  function cardsLabel(cards) {
    const parts = [];
    for (let r = 0; r < NUM_RES; r++) {
      if (cards[r] > 0) {
        parts.push(cards[r] + " " + RESOURCES[r]);
      }
    }
    return parts.length > 0 ? parts.join(" + ") : "nothing";
  }
  function planLabel(board, plan) {
    if (plan.actions.length === 0) {
      return "save (no trades, no builds)";
    }
    const parts = [];
    let i = 0;
    while (i < plan.actions.length) {
      const a = plan.actions[i];
      if (a.type === "bank") {
        let count = 0;
        let j = i;
        const groupGive = [0, 0, 0, 0, 0];
        const groupGet = [0, 0, 0, 0, 0];
        while (j < plan.actions.length && plan.actions[j].type === "bank") {
          groupGive[plan.actions[j].give] += 1;
          groupGet[plan.actions[j].get] += 1;
          count += 1;
          j += 1;
        }
        parts.push("bank/port trade (" + count + "x: " + cardsLabelTrades(groupGive) + " -> " + cardsLabel(groupGet) + ")");
        i = j;
      } else {
        parts.push(actionLabel(board, a));
        i += 1;
      }
    }
    return parts.join("; ");
  }
  function cardsLabelTrades(giveCounts) {
    const parts = [];
    for (let r = 0; r < NUM_RES; r++) {
      if (giveCounts[r] > 0) {
        parts.push(RESOURCES[r]);
      }
    }
    return "give " + parts.join("+");
  }
  const KEEP_NEED = [1, 1, 1, 2, 3];
  function cheapDiscard(s, p) {
    const k = discardCount(s, p);
    const hand = handOf(s, p);
    const cards = [0, 0, 0, 0, 0];
    for (let i = 0; i < k; i++) {
      let best = -1;
      let bestExcess = -Infinity;
      for (let r = 0; r < NUM_RES; r++) {
        if (hand[r] < 1 - 1e-9) {
          continue;
        }
        const excess = hand[r] - KEEP_NEED[r];
        const better = excess > bestExcess || (excess === bestExcess && s.board.resWeight[r] < s.board.resWeight[best]);
        if (better) {
          bestExcess = excess;
          best = r;
        }
      }
      hand[best] -= 1;
      cards[best] += 1;
    }
    return cards;
  }
  const SMALL_PLAN_OPTS = { maxPlans: 4, spotsPerType: 2, maxBuilds: 2, towardTargets: false };
  function ownLookaheadValue(s, p, params) {
    const st = cloneState(s);
    for (let k = 0; k < st.nP; k++) {
      produceExpected(st, p);
    }
    st.cur = p;
    st.rolled = true;
    if (st.phase === PHASE_OVER) {
      return relativeValue(st, p, params);
    }
    const plans = generatePlans(st, p, SMALL_PLAN_OPTS, params);
    return plans[0].score;
  }
  function enumerateDiscards(hand, k) {
    const results = [];
    const current = [0, 0, 0, 0, 0];
    function rec(r, left) {
      if (r === NUM_RES) {
        if (left === 0) {
          results.push(current.slice());
        }
        return;
      }
      const maxTake = Math.min(left, Math.round(hand[r]));
      for (let take = 0; take <= maxTake; take++) {
        current[r] = take;
        rec(r + 1, left - take);
      }
      current[r] = 0;
    }
    rec(0, k);
    return results;
  }
  function lookaheadDiscard(s, p, params) {
    const k = discardCount(s, p);
    const hand = handOf(s, p);
    const options = enumerateDiscards(hand, k);
    let best = null;
    let bestValue = -Infinity;
    for (const cards of options) {
      const st = cloneState(s);
      doDiscard(st, p, cards);
      const value = ownLookaheadValue(st, p, params);
      if (value > bestValue + 1e-9) {
        bestValue = value;
        best = cards;
      }
    }
    return best;
  }
  function chooseRobberByValue(s, roller, params, objective) {
    const obj =
      objective ||
      function (st) {
        return relativeValue(st, roller, params);
      };
    let bestHex = -1;
    let bestScore = -Infinity;
    for (let h = 0; h < GEO.numHexes; h++) {
      if (h === s.robber) {
        continue;
      }
      const st = cloneState(s);
      st.robber = h;
      const value = obj(st);
      if (value > bestScore + 1e-9) {
        bestScore = value;
        bestHex = h;
      }
    }
    const victims = robberVictims(s, bestHex, roller);
    let victim = -1;
    let victimValue = -Infinity;
    for (const q of victims) {
      const value = playerValue(s, q, params);
      if (value > victimValue + 1e-9) {
        victimValue = value;
        victim = q;
      }
    }
    return { hex: bestHex, victim: victim };
  }
  function vertexPips(board, v) {
    let total = 0;
    for (const h of GEO.vertHexes[v]) {
      total += PIPS[board.hexNum[h]];
    }
    return total;
  }
  function setupRoadToward(s, v, spotScore) {
    let bestEdge = -1;
    let bestScore = -Infinity;
    for (const e of GEO.vertEdges[v]) {
      if (s.eOwner[e] !== -1) {
        continue;
      }
      const a = GEO.edgeVerts[e][0];
      const w = a === v ? GEO.edgeVerts[e][1] : a;
      let score = 0;
      for (const x of GEO.vertVerts[w]) {
        if (x !== v && isSpotFree(s, x)) {
          score = Math.max(score, spotScore(x));
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestEdge = e;
      }
    }
    return bestEdge;
  }
  function makeRandomPolicy(seed) {
    const rng = mulberry32(seed);
    return {
      name: "Random",
      kind: "random",
      chooseSetup: function (s) {
        const spots = legalSetupSettlements(s);
        const v = spots[randInt(rng, spots.length)];
        const st = cloneState(s);
        doSetupSettlement(st, v);
        const roads = legalSetupRoads(st);
        return { v: v, e: roads[randInt(rng, roads.length)] };
      },
      chooseTurn: function (s) {
        const st = cloneState(s);
        const actions = [];
        for (let i = 0; i < 8; i++) {
          const legal = legalActions(st).filter(function (a) {
            return a.type !== "end";
          });
          if (legal.length === 0 || rng() < 0.3) {
            break;
          }
          const a = legal[randInt(rng, legal.length)];
          doAction(st, a, true);
          actions.push(a);
          if (st.phase === PHASE_OVER) {
            break;
          }
        }
        return { actions: actions };
      },
      respondToTrade: function () {
        const accept = rng() < 0.5;
        return { accept: accept, dV: accept ? 1 : -1, reason: "random" };
      },
      chooseDiscard: function (s, p) {
        const k = discardCount(s, p);
        const hand = handOf(s, p);
        const cards = [0, 0, 0, 0, 0];
        for (let i = 0; i < k; i++) {
          const pool = [];
          for (let r = 0; r < NUM_RES; r++) {
            for (let c = 0; c < Math.round(hand[r] - cards[r]); c++) {
              pool.push(r);
            }
          }
          cards[pool[randInt(rng, pool.length)]] += 1;
        }
        return cards;
      },
      chooseRobber: function (s) {
        let hex = randInt(rng, GEO.numHexes);
        if (hex === s.robber) {
          hex = (hex + 1) % GEO.numHexes;
        }
        const victims = robberVictims(s, hex, s.cur);
        return { hex: hex, victim: victims.length > 0 ? victims[randInt(rng, victims.length)] : -1 };
      },
    };
  }
  function buildProgress(hand) {
    let best = 0;
    for (const name of ["city", "settlement", "road"]) {
      const cost = COST[name];
      let have = 0;
      let need = 0;
      for (let r = 0; r < NUM_RES; r++) {
        have += Math.min(hand[r], cost[r]);
        need += cost[r];
      }
      const weight = name === "road" ? 0.5 : 1;
      best = Math.max(best, (weight * have) / need);
    }
    return best;
  }
  function makeBaselinePolicy() {
    return {
      name: "Baseline",
      kind: "baseline",
      chooseSetup: function (s) {
        let bestV = -1;
        let bestPips = -1;
        for (const v of legalSetupSettlements(s)) {
          const pips = vertexPips(s.board, v);
          if (pips > bestPips) {
            bestPips = pips;
            bestV = v;
          }
        }
        const st = cloneState(s);
        doSetupSettlement(st, bestV);
        const e = setupRoadToward(st, bestV, function (x) {
          return vertexPips(s.board, x);
        });
        return { v: bestV, e: e };
      },
      chooseTurn: function (s) {
        const p = s.cur;
        const st = cloneState(s);
        const actions = [];
        for (let step = 0; step < 6; step++) {
          if (st.phase === PHASE_OVER) {
            break;
          }
          const rates = bankRates(st, p);
          let chosen = null;
          const cities = legalCitySpots(st, p);
          if (cities.length > 0) {
            const trades = fundingTrades(st, p, COST.city, rates);
            if (trades) {
              cities.sort(function (a, b) {
                return vertexPips(st.board, b) - vertexPips(st.board, a);
              });
              chosen = { kind: "city", at: cities[0], trades: trades };
            }
          }
          const spots = legalSettlementSpots(st, p);
          if (!chosen && spots.length > 0) {
            const trades = fundingTrades(st, p, COST.settlement, rates);
            if (trades) {
              spots.sort(function (a, b) {
                return vertexPips(st.board, b) - vertexPips(st.board, a);
              });
              chosen = { kind: "settlement", at: spots[0], trades: trades };
            }
          }
          if (!chosen && spots.length === 0 && st.settLeft[p] > 0) {
            const roads = legalRoadSpots(st, p);
            const trades = fundingTrades(st, p, COST.road, rates);
            if (roads.length > 0 && trades) {
              let bestEdge = -1;
              let bestScore = -1;
              for (const e of roads) {
                const probe = cloneState(st);
                probe.eOwner[e] = p;
                let score = 0;
                for (let v = 0; v < GEO.numVerts; v++) {
                  if (isSpotFree(probe, v) && touchesOwnRoad(probe, p, v)) {
                    score = Math.max(score, vertexPips(st.board, v) + 1);
                  }
                }
                if (score === 0) {
                  for (const v of GEO.edgeVerts[e]) {
                    for (const w of GEO.vertVerts[v]) {
                      if (isSpotFree(probe, w)) {
                        score = Math.max(score, 0.5 * vertexPips(st.board, w));
                      }
                    }
                  }
                }
                if (score > bestScore) {
                  bestScore = score;
                  bestEdge = e;
                }
              }
              chosen = { kind: "road", at: bestEdge, trades: trades };
            }
          }
          if (!chosen) {
            break;
          }
          applyBuildOption(st, p, chosen);
          for (const a of optionActions(chosen)) {
            actions.push(a);
          }
        }
        return { actions: actions };
      },
      respondToTrade: function (s, offer) {
        const me = offer.to;
        const before = handOf(s, me);
        const after = before.slice();
        for (let r = 0; r < NUM_RES; r++) {
          after[r] += offer.give[r] - offer.get[r];
        }
        const dV = buildProgress(after) - buildProgress(before);
        const accept = dV > TRADE_EPSILON;
        return { accept: accept, dV: dV, reason: accept ? "gets closer to a build" : "no progress toward a build" };
      },
      chooseDiscard: function (s, p) {
        return cheapDiscard(s, p);
      },
      chooseRobber: function (s) {
        const me = s.cur;
        let bestHex = -1;
        let bestScore = -Infinity;
        for (let h = 0; h < GEO.numHexes; h++) {
          if (h === s.robber || s.board.hexNum[h] === 0) {
            continue;
          }
          let score = 0;
          let touchesMe = false;
          for (const v of GEO.hexVerts[h]) {
            const owner = s.vOwner[v];
            if (owner === me) {
              touchesMe = true;
            } else if (owner >= 0) {
              score += PIPS[s.board.hexNum[h]] * s.vLevel[v] * (1 + 0.1 * victoryPoints(s, owner));
            }
          }
          if (touchesMe) {
            score -= 100;
          }
          if (score > bestScore) {
            bestScore = score;
            bestHex = h;
          }
        }
        const victims = robberVictims(s, bestHex, me);
        let victim = -1;
        let bestVp = -1;
        for (const q of victims) {
          if (victoryPoints(s, q) > bestVp) {
            bestVp = victoryPoints(s, q);
            victim = q;
          }
        }
        return { hex: bestHex, victim: victim };
      },
    };
  }
  const SOLVER_DEFAULT = { N: 1, dice: "scenario", K: 16, M: 8, oppM: 6, oppModel: "maxn", innerDepth: 0, truncate: true, mergeChance: true, params: EVAL_DEFAULT, timeBudgetMs: 0, seed: 0, checkConsistency: false };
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
  function newContext(s, root, cfg, N) {
    return { cfg: cfg, root: root, N: N, nP: s.nP, params: cfg.params, nodes: 0, deadline: 0, scenario: null, trajLen: (N + 1) * s.nP, rootOpts: rootPlanOptions(cfg), oppOpts: opponentPlanOptions(cfg) };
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
  function resolveSevenInTree(s, ctx, stealUniform, branchSteal) {
    for (let q = 0; q < s.nP; q++) {
      if (discardCount(s, q) > 0) {
        doDiscard(s, q, cheapDiscard(s, q));
      }
    }
    const roller = s.cur;
    let objective;
    if (roller !== ctx.root && ctx.cfg.oppModel === "paranoid") {
      objective = function (st) {
        return -relativeValue(st, ctx.root, ctx.params);
      };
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
  function rollOutcomes(s, ctx, rollIndex) {
    const model = ctx.cfg.dice;
    if (model === "nominal") {
      const st = cloneState(s);
      produceExpected(st);
      st.rolled = true;
      st.lastRoll = 0;
      return [{ prob: 1, state: st }];
    }
    if (model === "scenario") {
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
      const key = stateKey(o.state) + "#" + o.state.lastRoll;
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
  function opponentChoice(s, ctx) {
    const mover = s.cur;
    let scoreFn;
    if (ctx.cfg.oppModel === "paranoid") {
      scoreFn = function (st) {
        return -relativeValue(st, ctx.root, ctx.params);
      };
    } else if (ctx.cfg.innerDepth >= 1) {
      scoreFn = function (st) {
        return ownLookaheadValue(st, mover, ctx.params);
      };
    } else {
      scoreFn = function (st) {
        return relativeValue(st, mover, ctx.params);
      };
    }
    const plans = generatePlans(s, mover, ctx.oppOpts, ctx.params, scoreFn);
    if (ctx.cfg.checkConsistency) {
      let best = -Infinity;
      for (const plan of plans) {
        best = Math.max(best, scoreFn(plan.state));
      }
      if (scoreFn(plans[0].state) < best - 1e-9) {
        throw new Error("max^n consistency: opponent did not pick its best plan");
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
  function evaluateFirstPlan(plan, ctx, scenarios) {
    if (ctx.N === 0 || plan.state.phase === PHASE_OVER) {
      return leafValue(plan.state, ctx, 0);
    }
    if (ctx.cfg.dice !== "scenario") {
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
    if (cfg.dice === "exact" && N > 1) {
      throw new Error("exact chance nodes are only supported for N <= 1");
    }
    const ctx = newContext(s, root, cfg, N);
    ctx.deadline = deadline || 0;
    const scenarios = cfg.dice === "scenario" ? makeScenarios(cfg, s, root, 4 * s.nP * (N + 1)) : null;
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
    return { root: root, N: N, candidates: candidates, bestIndex: bestIndex, best: candidates[bestIndex], nodes: ctx.nodes };
  }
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
    const maxN = cfg.dice === "exact" ? Math.min(cfg.N, 1) : cfg.N;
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
    const scenarios = cfg.dice === "scenario" ? makeScenarios(cfg, s, perspective, 4 * s.nP * (N + 2)) : null;
    function fromMover() {
      const plan = opponentChoice(s, ctx);
      return afterTurn(plan.state, ctx, 1, 0);
    }
    if (cfg.dice !== "scenario") {
      return fromMover().w;
    }
    const items = [];
    for (const scenario of scenarios) {
      ctx.scenario = scenario;
      items.push({ prob: 1 / scenarios.length, value: fromMover() });
    }
    return weightedSum(items).w;
  }
  const TERM_LABELS = { vp: "VP", prod: "production", spots: "open spots", cards: "cards over 7", hand: "cards in hand", win: "win bonus", rival: "rival" };
  function principalVariation(s, plan, cfg) {
    const root = s.cur;
    const nominal = solverConfig(cfg);
    nominal.dice = "nominal";
    const line = [{ player: root, label: planLabel(s.board, plan), note: "executed now" }];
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
        line.push({ player: root, label: planLabel(st.board, chosen), note: "own plan in " + rootTurns + " round" + (rootTurns > 1 ? "s" : "") });
        st = chosen.state;
        if (rootTurns >= N) {
          break;
        }
      } else {
        const ctx = newContext(st, root, nominal, N);
        const chosen = opponentChoice(st, ctx);
        line.push({ player: st.cur, label: planLabel(st.board, chosen), note: "expected reply" });
        st = chosen.state;
      }
    }
    return line;
  }
  function explainResult(s, result) {
    const root = result.root;
    const sorted = result.candidates.slice().sort(function (a, b) {
      return b.score - a.score;
    });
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
      return { rank: i + 1, label: planLabel(s.board, c.plan), actions: c.plan.actions, value: c.score, terms: terms, predictedVP: traj, chosen: c === result.best };
    });
    let decisive = null;
    let sentence = "";
    const who = "P" + (root + 1);
    if (candidates.length === 1) {
      sentence = who + " had one feasible plan: " + candidates[0].label + ".";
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
      sentence = who + ' chose "' + a.label + '". It beats "' + b.label + '" by ' + fmtSigned(margin) + " in expected W; the deciding term is " + TERM_LABELS[bestTerm] + " (" + fmtSigned(diffs[bestTerm]) + ")";
      if (diffs[worstTerm] < -0.005) {
        sentence += ", partly offset by " + TERM_LABELS[worstTerm] + " (" + fmtSigned(diffs[worstTerm]) + ")";
      }
      sentence += ".";
    }
    return { player: root, turn: s.turn, horizon: result.N, effectiveN: result.effectiveN, nodes: result.totalNodes || result.nodes, timeMs: result.timeMs, candidates: candidates, decisive: decisive, sentence: sentence };
  }
  function fmtSigned(x) {
    const sign = x >= 0 ? "+" : "";
    return sign + x.toFixed(2);
  }
  function explain(s, cfgIn) {
    const result = solve(s, cfgIn);
    const info = explainResult(s, result);
    const cfg = solverConfig(cfgIn);
    cfg.N = result.N;
    info.pv = principalVariation(s, result.best.plan, cfg);
    info.config = { N: cfg.N, dice: cfg.dice, K: cfg.K, M: cfg.M, oppModel: cfg.oppModel, innerDepth: cfg.innerDepth, seed: cfg.seed, truncate: cfg.truncate };
    return info;
  }
  function makeMpcPolicy(options) {
    const opts = options || {};
    const cfg = solverConfig(opts);
    cfg.params = evalParams(opts.params);
    const placement = opts.placement || "pips";
    const baseline = makeBaselinePolicy();
    const valueCache = new Map();
    const label = opts.label || (cfg.oppModel === "paranoid" ? "Robust MPC" : "MPC") + " N=" + cfg.N;
    const policy = {
      name: label,
      kind: "mpc",
      cfg: cfg,
      placement: placement,
      chooseSetup: function (s) {
        if (placement === "mpc") {
          return chooseSetupMaxn(s, { params: Object.assign({}, cfg.params, { alpha: 8 }), depth: opts.setupDepth, timeBudgetMs: opts.setupTimeMs });
        }
        return baseline.chooseSetup(s);
      },
      chooseTurn: function (s, game) {
        const runCfg = solverConfig(cfg);
        runCfg.seed = game ? game.seed : cfg.seed;
        const result = solve(s, runCfg);
        const info = { effectiveN: result.effectiveN, nodes: result.totalNodes || result.nodes, timeMs: result.timeMs, value: result.best.score, predictedVP: Array.from(result.best.value.traj), candidates: result.candidates.length };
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
      respondToTrade: function (s, offer, game) {
        const me = offer.to;
        const runCfg = solverConfig(cfg);
        runCfg.seed = game ? game.seed : cfg.seed;
        const key = stateKey(s) + "#" + me;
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
      proposeTrades: true,
    };
    return policy;
  }
  function makePolicy(spec) {
    if (spec.type === "baseline") {
      const policy = makeBaselinePolicy();
      if (spec.placement === "mpc") {
        policy.name = "Baseline + MPC placement";
        policy.chooseSetup = function (s) {
          return chooseSetupMaxn(s, { params: evalParams(spec.params), depth: spec.setupDepth || 2 });
        };
      }
      return policy;
    }
    if (spec.type === "random") {
      return makeRandomPolicy(spec.seed || 1);
    }
    if (spec.type === "greedy") {
      const greedy = makeMpcPolicy(Object.assign({}, spec, { N: 0, label: "Greedy (N=0)" }));
      return greedy;
    }
    if (spec.type === "mpc") {
      return makeMpcPolicy(spec);
    }
    throw new Error("unknown policy type " + spec.type);
  }
  const TRADE_EPSILON = 0.01;
  const MAX_PLAYER_TRADES = 3;
  const TRADES_CONFIRMED_PER_ROUND = 3;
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
    return "P" + (offer.from + 1) + " gives " + cardsLabel(offer.give) + " to P" + (offer.to + 1) + " for " + cardsLabel(offer.get);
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
      const entry = { offer: offer, screenProp: screenProp, screenResp: screenResp, outcome: "", reason: "" };
      if (screenProp <= TRADE_EPSILON) {
        entry.outcome = "screened out";
        entry.reason = "not worth it to the proposer (cheap check)";
      } else if (screenResp <= TRADE_EPSILON) {
        entry.outcome = "screened out";
        entry.reason = "responder would not gain (cheap check)";
      } else {
        screened.push(entry);
      }
      if (record) {
        considered.push(entry);
      }
    }
    screened.sort(function (a, b) {
      return b.screenProp - a.screenProp;
    });
    const confirm = screened.slice(0, TRADES_CONFIRMED_PER_ROUND);
    for (let i = TRADES_CONFIRMED_PER_ROUND; i < screened.length; i++) {
      screened[i].outcome = "not asked";
      screened[i].reason = "ranked below the top " + TRADES_CONFIRMED_PER_ROUND + " by the cheap check";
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
        entry.outcome = "not proposed";
        entry.reason = "proposer loses value under its full MPC (dV " + fmtSigned(entry.dVprop) + ")";
      }
    }
    const ranked = confirm.filter(function (e) {
      return e.dVprop > TRADE_EPSILON;
    });
    ranked.sort(function (a, b) {
      return b.dVprop - a.dVprop;
    });
    return { ranked: ranked, considered: considered, enumerated: offers.length };
  }
  function beginTradeRound(game) {
    const s = game.state;
    const policy = game.policies[s.cur];
    const result = rankOffers(s, policy, game, game.record);
    return { proposer: s.cur, leader: leaderOf(s), ranked: result.ranked, considered: result.considered, enumerated: result.enumerated, next: 0, executed: null };
  }
  function answerOffer(game, round, entry, answer) {
    const s = game.state;
    entry.dVresp = answer.dV;
    game.offersAsked += 1;
    const proposerAgrees = round.humanProposer === true || entry.dVprop > TRADE_EPSILON;
    if (answer.dV > TRADE_EPSILON && proposerAgrees) {
      entry.outcome = "executed";
      entry.reason = answer.human ? "accepted by you" : "both sides gain";
      game.offersAccepted += 1;
      const o = entry.offer;
      if (!isLegalPlayerTrade(s, o.from, o.to, o.give, o.get)) {
        throw new Error("illegal player trade");
      }
      if (!answer.human && !round.humanProposer && !(entry.dVprop > TRADE_EPSILON && entry.dVresp > TRADE_EPSILON)) {
        throw new Error("trade executed without both dV > eps");
      }
      doAction(s, { type: "trade", from: o.from, to: o.to, give: o.give, get: o.get }, true);
      game.tradesExecuted += 1;
      round.executed = entry;
      const proposerText = round.humanProposer ? "your offer" : "dV " + fmtSigned(entry.dVprop);
      logEvent(game, offerLabel(o) + " (" + proposerText + " / " + (answer.human ? "accepted by you" : "dV " + fmtSigned(entry.dVresp)) + ")");
      return true;
    }
    entry.outcome = "refused";
    if (answer.human) {
      entry.reason = "declined by you";
    } else if (round.leader === round.proposer) {
      game.refusalsOfLeader += 1;
      entry.reason = "helps the leader, who is at " + victoryPoints(s, round.proposer) + " VP";
    } else {
      entry.reason = "responder loses value (dV " + fmtSigned(answer.dV) + ")";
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
        return { label: offerLabel(e.offer), to: e.offer.to, give: e.offer.give, get: e.offer.get, screenProp: e.screenProp, screenResp: e.screenResp, dVprop: e.dVprop, dVresp: e.dVresp, outcome: e.outcome, reason: e.reason };
      }),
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
  function createGame(config) {
    const seed = config.seed >>> 0;
    const board = makeBoard(config.layout || "random", mulberry32(hashInts(seed, 0)));
    const state = newState(board, config.nP || 4, config.vpTarget || 10, config.firstPlayer || 0);
    return { seed: seed, state: state, diceRng: mulberry32(hashInts(seed, 1)), stealRng: mulberry32(hashInts(seed, 2)), policies: config.policies, trading: config.trading !== false, maxTurns: config.maxTurns || MAX_TURNS_DEFAULT, check: config.checkInvariants !== false, record: config.record === true, log: [], tradeLog: [], decisions: [], timeline: [], rolls: [], tradesExecuted: 0, offersAsked: 0, offersAccepted: 0, refusalsOfLeader: 0 };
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
    logEvent(game, "P" + (p + 1) + " placed a settlement at v" + choice.v + " (" + vertexLabel(s.board, choice.v) + ")");
    doAction(s, { type: "setupSettlement", v: choice.v }, true);
    doAction(s, { type: "setupRoad", e: choice.e }, true);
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
        throw new Error("illegal discard by P" + (q + 1));
      }
      count += cards[r];
    }
    if (count !== k) {
      throw new Error("wrong discard count by P" + (q + 1));
    }
    doAction(s, { type: "discard", player: q, cards: cards }, false);
    logEvent(game, "P" + (q + 1) + " discarded " + cardsLabel(cards));
  }
  function applyRobberChoice(game, hex, chosenVictim) {
    const s = game.state;
    if (hex === s.robber || hex < 0 || hex >= GEO.numHexes) {
      throw new Error("illegal robber move");
    }
    const victims = robberVictims(s, hex, s.cur);
    let victim = chosenVictim;
    if (victims.length === 0) {
      victim = -1;
    } else if (victims.indexOf(victim) < 0) {
      throw new Error("illegal robber victim");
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
    doAction(s, { type: "robber", hex: hex, victim: victim, stolen: stolen }, false);
    const where = s.board.hexRes[hex] === DESERT ? "the desert" : RESOURCES[s.board.hexRes[hex]] + " " + s.board.hexNum[hex];
    logEvent(game, "P" + (s.cur + 1) + " moved the robber to " + where + (victim >= 0 ? " and stole from P" + (victim + 1) : ""));
    return stolen;
  }
  function resolveRoll(game, sum) {
    const s = game.state;
    doAction(s, { type: "rollResult", sum: sum }, false);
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
    logEvent(game, "P" + (p + 1) + " rolled " + sum);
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
      logEvent(game, "P" + (p + 1) + ": " + planLabel(s.board, { actions: result.actions }));
    }
    if (game.check) {
      checkInvariants(s);
    }
    if (s.phase === PHASE_OVER) {
      recordTimeline(game);
      return;
    }
    doAction(s, { type: "end" }, true);
    recordTimeline(game);
  }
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
    game.predictions = game.openPredictions.filter(function (pred) {
      return Object.keys(pred.errors).length > 0;
    });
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
    return { seed: game.seed, winner: s.winner, turns: s.turn, vp: vp, tradesExecuted: game.tradesExecuted, offersAsked: game.offersAsked, offersAccepted: game.offersAccepted, refusalsOfLeader: game.refusalsOfLeader, log: game.record ? game.log : undefined, tradeLog: game.record ? game.tradeLog : undefined, decisions: game.record ? game.decisions : undefined, game: game.record ? game : undefined };
  }
  function playerResourceSet(s, p) {
    const has = [false, false, false, false, false];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (s.vOwner[v] !== p) {
        continue;
      }
      for (const h of GEO.vertHexes[v]) {
        if (s.board.hexRes[h] !== DESERT) {
          has[s.board.hexRes[h]] = true;
        }
      }
    }
    return has;
  }
  function vertexScore(s, p, v) {
    const board = s.board;
    let production = 0;
    const gives = [false, false, false, false, false];
    const pipsOfRes = [0, 0, 0, 0, 0];
    for (const h of GEO.vertHexes[v]) {
      const r = board.hexRes[h];
      if (r === DESERT) {
        continue;
      }
      production += PIPS[board.hexNum[h]] * board.resWeight[r];
      gives[r] = true;
      pipsOfRes[r] += PIPS[board.hexNum[h]];
    }
    let distinct = 0;
    for (let r = 0; r < NUM_RES; r++) {
      if (gives[r]) {
        distinct += 1;
      }
    }
    const diversity = 0.5 * distinct;
    const had = playerResourceSet(s, p);
    const after = had.map(function (x, r) {
      return x || gives[r];
    });
    let pairs = 0;
    if (after[WOOD] && after[BRICK] && !(had[WOOD] && had[BRICK])) {
      pairs += 1;
    }
    if (after[ORE] && after[WHEAT] && !(had[ORE] && had[WHEAT])) {
      pairs += 1;
    }
    let port = 0;
    const portType = board.portOfVertex[v];
    if (portType === PORT_GENERIC) {
      port = 1;
    } else if (portType >= 0) {
      let ownPips = pipsOfRes[portType];
      for (let w = 0; w < GEO.numVerts; w++) {
        if (s.vOwner[w] !== p) {
          continue;
        }
        for (const h of GEO.vertHexes[w]) {
          if (board.hexRes[h] === portType) {
            ownPips += PIPS[board.hexNum[h]];
          }
        }
      }
      port = 0.3 * ownPips;
    }
    return { total: production + diversity + pairs + port, production: production, diversity: diversity, pairs: pairs, port: port };
  }
  function setupPick(s, v) {
    const p = s.cur;
    const st = cloneState(s);
    doSetupSettlement(st, v);
    const e = setupRoadToward(st, v, function (x) {
      return vertexScore(st, p, x).total;
    });
    doSetupRoad(st, e);
    return { state: st, v: v, e: e };
  }
  function topSetupCandidates(s, count) {
    const p = s.cur;
    const list = legalSetupSettlements(s).map(function (v) {
      return { v: v, score: vertexScore(s, p, v).total };
    });
    list.sort(function (a, b) {
      return b.score - a.score || a.v - b.v;
    });
    return list.slice(0, count);
  }
  function completeSetupGreedily(s) {
    let st = s;
    while (st.phase === PHASE_SETUP) {
      const best = topSetupCandidates(st, 1)[0];
      st = setupPick(st, best.v).state;
    }
    return st;
  }
  const SETUP_CANDIDATES = 12;
  function setupSearch(s, depth, params, counter, deadline) {
    counter.nodes += 1;
    if (deadline > 0 && (counter.nodes & 31) === 0 && Date.now() > deadline) {
      throw SEARCH_ABORT;
    }
    if (s.phase !== PHASE_SETUP) {
      return relativeValues(s, params);
    }
    if (depth === 0) {
      return relativeValues(completeSetupGreedily(s), params);
    }
    const p = s.cur;
    let best = null;
    for (const cand of topSetupCandidates(s, SETUP_CANDIDATES)) {
      const value = setupSearch(setupPick(s, cand.v).state, depth - 1, params, counter, deadline);
      if (best === null || value[p] > best[p] + 1e-12) {
        best = value;
      }
    }
    return best;
  }
  function chooseSetupMaxn(s, opts) {
    const o = opts || {};
    const params = o.params || EVAL_DEFAULT;
    const maxDepth = o.depth || 2;
    const budget = o.timeBudgetMs || 0;
    const deadline = budget > 0 ? Date.now() + budget : 0;
    const p = s.cur;
    const candidates = topSetupCandidates(s, SETUP_CANDIDATES);
    let bestV = candidates[0].v;
    let reached = 0;
    const lastDepth = budget > 0 ? 8 : maxDepth;
    for (let depth = 1; depth <= lastDepth; depth++) {
      const counter = { nodes: 0 };
      let depthBest = -1;
      let depthValue = -Infinity;
      try {
        for (const cand of candidates) {
          const value = setupSearch(setupPick(s, cand.v).state, depth - 1, params, counter, depth === 1 ? 0 : deadline);
          if (value[p] > depthValue + 1e-12) {
            depthValue = value[p];
            depthBest = cand.v;
          }
        }
      } catch (err) {
        if (err === SEARCH_ABORT) {
          break;
        }
        throw err;
      }
      bestV = depthBest;
      reached = depth;
      if (deadline > 0 && Date.now() > deadline) {
        break;
      }
    }
    const pick = setupPick(s, bestV);
    return { v: bestV, e: pick.e, depth: reached };
  }
  function placementHeatmap(s, p) {
    const cells = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      const score = vertexScore(s, p, v);
      cells.push({ v: v, score: score.total, pips: vertexPips(s.board, v), legal: s.phase === PHASE_SETUP ? isSpotFree(s, v) : false });
    }
    return cells;
  }
  return { mulberry32: mulberry32, hashInts: hashInts, randInt: randInt, shuffleInPlace: shuffleInPlace, RESOURCES: RESOURCES, NUM_RES: NUM_RES, COST: COST, PIECE_LIMITS: PIECE_LIMITS, SUM_PROB: SUM_PROB, PIPS: PIPS, GEO: GEO, PORT_GENERIC: PORT_GENERIC, DESERT: DESERT, makeBoard: makeBoard, newState: newState, cloneState: cloneState, stateKey: stateKey, handTotal: handTotal, handOf: handOf, victoryPoints: victoryPoints, setupOrder: setupOrder, isSpotFree: isSpotFree, canBuildSettlementAt: canBuildSettlementAt, canBuildCityAt: canBuildCityAt, canBuildRoadAt: canBuildRoadAt, hasResources: hasResources, legalSettlementSpots: legalSettlementSpots, legalRoadSpots: legalRoadSpots, legalCitySpots: legalCitySpots, legalSetupSettlements: legalSetupSettlements, legalSetupRoads: legalSetupRoads, longestRoadFor: longestRoadFor, recomputeRoads: recomputeRoads, bankRate: bankRate, bankRates: bankRates, isLegalPlayerTrade: isLegalPlayerTrade, produce: produce, produceExpected: produceExpected, discardCount: discardCount, robberVictims: robberVictims, doAction: doAction, applyAction: applyAction, legalActions: legalActions, illegalReason: illegalReason, rollDice: rollDice, isTerminal: isTerminal, checkInvariants: checkInvariants, doSetupSettlement: doSetupSettlement, doSetupRoad: doSetupRoad, doBuild: doBuild, doBankTrade: doBankTrade, doPlayerTrade: doPlayerTrade, doDiscard: doDiscard, doRobber: doRobber, doEndTurn: doEndTurn, PHASE_SETUP: PHASE_SETUP, PHASE_MAIN: PHASE_MAIN, PHASE_OVER: PHASE_OVER, EVAL_DEFAULT: EVAL_DEFAULT, EVAL_PRESETS: EVAL_PRESETS, evalParams: evalParams, termsTotal: termsTotal, handCardValue: handCardValue, valueTerms: valueTerms, playerValue: playerValue, allPlayerValues: allPlayerValues, relativeValues: relativeValues, relativeValue: relativeValue, relativeTerms: relativeTerms, TERM_NAMES: TERM_NAMES, productionPerRoll: productionPerRoll, weightedProductionPerRound: weightedProductionPerRound, openSpotsWithinTwoRoads: openSpotsWithinTwoRoads, cardUnitValues: cardUnitValues, generatePlans: generatePlans, fundingTrades: fundingTrades, buildOptions: buildOptions, planLabel: planLabel, actionLabel: actionLabel, vertexLabel: vertexLabel, cardsLabel: cardsLabel, cheapDiscard: cheapDiscard, lookaheadDiscard: lookaheadDiscard, ownLookaheadValue: ownLookaheadValue, chooseRobberByValue: chooseRobberByValue, makeRandomPolicy: makeRandomPolicy, makeBaselinePolicy: makeBaselinePolicy, vertexPips: vertexPips, TRADE_EPSILON: TRADE_EPSILON, createGame: createGame, stepGame: stepGame, playGame: playGame, summarizeGame: summarizeGame, SOLVER_DEFAULT: SOLVER_DEFAULT, solverConfig: solverConfig, solve: solve, solveFixed: solveFixed, positionValue: positionValue, explain: explain, explainResult: explainResult, principalVariation: principalVariation, makeScenarios: makeScenarios, makeMpcPolicy: makeMpcPolicy, makePolicy: makePolicy, chooseSetupMaxn: chooseSetupMaxn, enumerateOffers: enumerateOffers, rankOffers: rankOffers, runTradePhase: runTradePhase, offerLabel: offerLabel, leaderOf: leaderOf, MAX_PLAYER_TRADES: MAX_PLAYER_TRADES, vertexScore: vertexScore, placementHeatmap: placementHeatmap, topSetupCandidates: topSetupCandidates, setupPick: setupPick, completeSetupGreedily: completeSetupGreedily, applyDiscardChoice: applyDiscardChoice, applyRobberChoice: applyRobberChoice, resolveRoll: resolveRoll, playMainTurn: playMainTurn, playSetupStep: playSetupStep, logEvent: logEvent, beginTradeRound: beginTradeRound, answerOffer: answerOffer, endTradeRound: endTradeRound, fmtSigned: fmtSigned, trackPrediction: trackPrediction, recordTimeline: recordTimeline };
})();

const catanPlayerColors = ["#025373", "#d9731f", "#7a4bc2", "#3a3f47"];
const catanPlayerNames = ["Blue", "Orange", "Purple", "Gray"];
const catanResourceColors = ["#3f7a3a", "#b4532f", "#a6cf6a", "#e9c64b", "#8e939c", "#e6d7ae"];
const catanResourceNames = ["Wood", "Brick", "Sheep", "Wheat", "Ore", "Desert"];
const catanAutoPlayDelayMillis = 650;
let catanCurrentGame = null;
let catanPlayerDescriptions = [];
let catanIsAutoPlaying = false;
let catanLastStepMillis = 0;
let catanLastStepDurationMillis = 0;
let catanIsThinking = false;
let catanThinkingFrame = 0;
let catanPanelHoverRegions = [];
let catanBlueOpeningPicks = [];
let catanFirstPlayer = 0;

function setup() {
  createCanvas(windowWidth, windowHeight);
  document.getElementById("catanStepTurnButton").addEventListener("click", catanHandleStepTurnButton);
  document.getElementById("catanPlayPauseButton").addEventListener("click", catanHandlePlayPauseButton);
  document.getElementById("catanNewBoardButton").addEventListener("click", catanHandleNewBoardButton);
  document.getElementById("catanSaveLogButton").addEventListener("click", catanSaveLog);
  document.getElementById("catanHorizonSelect").addEventListener("change", catanStartNewGame);
  document.getElementById("catanOpponentSelect").addEventListener("change", catanStartNewGame);
  document.getElementById("catanTradingToggle").addEventListener("change", catanStartNewGame);
  document.getElementById("catanSeedInput").addEventListener("change", catanStartNewGame);
  catanStartNewGame();
}

function catanHandleStepTurnButton() {
  catanIsAutoPlaying = false;
  document.getElementById("catanPlayPauseButton").textContent = "Play";
  catanStepOneTurn();
}

function catanHandlePlayPauseButton() {
  catanIsAutoPlaying = !catanIsAutoPlaying;
  document.getElementById("catanPlayPauseButton").textContent = catanIsAutoPlaying ? "Pause" : "Play";
}

function catanHandleNewBoardButton() {
  document.getElementById("catanSeedInput").value = String(1 + Math.floor(Math.random() * 99999));
  catanStartNewGame();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}

function catanStartNewGame() {
  const horizonRounds = parseInt(document.getElementById("catanHorizonSelect").value, 10);
  const opponentChoice = document.getElementById("catanOpponentSelect").value;
  const tradingIsOn = document.getElementById("catanTradingToggle").checked;
  let gameSeed = parseInt(document.getElementById("catanSeedInput").value, 10);
  if (!(gameSeed >= 1)) {
    gameSeed = 1;
  }
  const allPolicies = [];
  allPolicies.push(CatanEngine.makePolicy({ type: "mpc", N: horizonRounds, dice: "scenario", K: 8, placement: "mpc" }));
  catanPlayerDescriptions = ["MPC controller, plans " + horizonRounds + (horizonRounds === 1 ? " round" : " rounds") + " ahead. Opening: searches its spots against every rival's best reply"];
  for (let seatIndex = 1; seatIndex < 4; seatIndex++) {
    if (opponentChoice === "mpc") {
      allPolicies.push(CatanEngine.makePolicy({ type: "mpc", N: 1, dice: "scenario", K: 8, placement: "mpc" }));
      catanPlayerDescriptions.push("MPC controller, plans 1 round ahead. Opening: same search as Blue");
    } else if (opponentChoice === "greedy") {
      allPolicies.push(CatanEngine.makePolicy({ type: "greedy", placement: "mpc" }));
      catanPlayerDescriptions.push("Greedy MPC: best plan for this turn only. Opening: same search as Blue");
    } else {
      allPolicies.push(CatanEngine.makePolicy({ type: "baseline" }));
      catanPlayerDescriptions.push("Scripted: city, else settlement, else road. Opening: the spot with the most pips");
    }
  }
  catanFirstPlayer = CatanEngine.hashInts(gameSeed, 9) % 4;
  catanCurrentGame = CatanEngine.createGame({ seed: gameSeed, nP: 4, vpTarget: 10, policies: allPolicies, trading: tradingIsOn, record: true, firstPlayer: catanFirstPlayer });
  catanBlueOpeningPicks = [];
  catanIsAutoPlaying = false;
  document.getElementById("catanPlayPauseButton").textContent = "Play";
  catanLastStepDurationMillis = 0;
  catanIsThinking = false;
}

function catanCsvField(fieldValue) {
  const fieldText = String(fieldValue);
  return "\"" + fieldText.replace(/"/g, "\"\"") + "\"";
}

function catanSaveLog() {
  const gameState = catanCurrentGame.state;
  const horizonText = document.getElementById("catanHorizonSelect").value;
  const opponentText = document.getElementById("catanOpponentSelect").value;
  const tradingText = document.getElementById("catanTradingToggle").checked ? "on" : "off";
  const csvLines = [];
  csvLines.push(["kind", "turn", "player", "text", "expected_W", "positions_searched", "milliseconds"].join(","));
  csvLines.push(["settings", "", "", catanCsvField("seed " + catanCurrentGame.seed + "; Blue lookahead " + horizonText + "; opponents " + opponentText + "; trading " + tradingText + "; first player " + catanPlayerNames[catanFirstPlayer]), "", "", ""].join(","));
  for (const logEntry of catanCurrentGame.log) {
    csvLines.push(["event", logEntry.turn, catanPlayerNames[logEntry.player], catanCsvField(catanReadableText(logEntry.text)), "", "", ""].join(","));
  }
  for (const decision of catanCurrentGame.decisions) {
    const planText = CatanEngine.planLabel(gameState.board, { actions: decision.actions });
    csvLines.push(["decision", decision.turn, catanPlayerNames[decision.player], catanCsvField(catanReadableText(planText)), decision.info.value.toFixed(3), decision.info.nodes, decision.info.timeMs].join(","));
  }
  const finalPoints = [];
  for (let playerIndex = 0; playerIndex < gameState.nP; playerIndex++) {
    finalPoints.push(catanPlayerNames[playerIndex] + " " + CatanEngine.victoryPoints(gameState, playerIndex) + " VP");
  }
  const winnerText = gameState.phase === CatanEngine.PHASE_OVER && gameState.winner >= 0 ? catanPlayerNames[gameState.winner] + " won" : "game not finished";
  csvLines.push(["result", gameState.turn, "", catanCsvField(winnerText + "; " + finalPoints.join(", ")), "", "", ""].join(","));
  const csvBlob = new Blob([csvLines.join("\n")], { type: "text/csv" });
  const downloadLink = document.createElement("a");
  downloadLink.href = URL.createObjectURL(csvBlob);
  downloadLink.download = "catan_mpc_seed" + catanCurrentGame.seed + "_turn" + gameState.turn + ".csv";
  downloadLink.click();
  URL.revokeObjectURL(downloadLink.href);
}

function catanStepOneTurn() {
  if (catanCurrentGame.state.phase === CatanEngine.PHASE_OVER) {
    catanIsAutoPlaying = false;
    document.getElementById("catanPlayPauseButton").textContent = "Play";
    return;
  }
  if (catanCurrentGame.state.cur === 0 && catanIsThinking === false) {
    catanIsThinking = true;
    catanThinkingFrame = frameCount;
    return;
  }
  catanIsThinking = false;
  const blueIsPickingOpening = catanCurrentGame.state.phase === CatanEngine.PHASE_SETUP && catanCurrentGame.state.cur === 0;
  const quickRankedSpots = blueIsPickingOpening ? CatanEngine.topSetupCandidates(catanCurrentGame.state, 5) : [];
  const stepStartMillis = millis();
  CatanEngine.stepGame(catanCurrentGame);
  catanLastStepDurationMillis = millis() - stepStartMillis;
  if (blueIsPickingOpening) {
    let chosenOpeningRoad = -1;
    for (const openingEdge of CatanEngine.GEO.vertEdges[catanCurrentGame.state.lastSetupVertex]) {
      if (catanCurrentGame.state.eOwner[openingEdge] === 0) {
        chosenOpeningRoad = openingEdge;
      }
    }
    catanBlueOpeningPicks.push({ vertex: catanCurrentGame.state.lastSetupVertex, edge: chosenOpeningRoad, quickRankedSpots: quickRankedSpots, millisTaken: Math.round(catanLastStepDurationMillis) });
  }
  catanLastStepMillis = millis();
  if (catanCurrentGame.state.phase === CatanEngine.PHASE_OVER) {
    catanIsAutoPlaying = false;
    document.getElementById("catanPlayPauseButton").textContent = "Play";
  }
}

function catanReadableText(rawText) {
  let readableText = rawText
    .replace(/P1/g, "Blue")
    .replace(/P2/g, "Orange")
    .replace(/P3/g, "Purple")
    .replace(/P4/g, "Gray")
    .replace(/ at v\d+ \(/g, " on (")
    .replace(/ \(no trades, no builds\)/, "");
  const roadMatches = Array.from(readableText.matchAll(/ on v(\d+)-v(\d+)/g));
  for (const roadMatch of roadMatches) {
    const firstEndHexes = CatanEngine.GEO.vertHexes[parseInt(roadMatch[1], 10)];
    const secondEndHexes = CatanEngine.GEO.vertHexes[parseInt(roadMatch[2], 10)];
    const sharedHexNames = [];
    for (const hexIndex of firstEndHexes) {
      if (secondEndHexes.indexOf(hexIndex) >= 0) {
        const hexResource = catanCurrentGame.state.board.hexRes[hexIndex];
        sharedHexNames.push(hexResource === CatanEngine.DESERT ? "desert" : catanResourceNames[hexResource].toLowerCase() + " " + catanCurrentGame.state.board.hexNum[hexIndex]);
      }
    }
    readableText = readableText.replace(roadMatch[0], " beside " + sharedHexNames.join(" and "));
  }
  return readableText;
}

function draw() {
  background(255);
  if (catanCurrentGame === null) {
    return;
  }
  if (catanIsThinking && frameCount > catanThinkingFrame + 1) {
    catanStepOneTurn();
  } else if (catanIsAutoPlaying && catanIsThinking === false && millis() - catanLastStepMillis > catanAutoPlayDelayMillis) {
    catanStepOneTurn();
  }
  catanPanelHoverRegions = [];
  const gameState = catanCurrentGame.state;
  const geometry = CatanEngine.GEO;
  const board = gameState.board;
  const titleBottom = document.getElementById("allContent").getBoundingClientRect().bottom;
  const topButtonsBottom = document.querySelector(".appletHeader").getBoundingClientRect().bottom;
  const bottomControlsTop = document.querySelector(".bottom-controls").getBoundingClientRect().top;
  const contentTop = Math.max(titleBottom, topButtonsBottom) + 8;
  let contentBottom = bottomControlsTop - 8;
  if (contentBottom < contentTop + 200) {
    contentBottom = height - 8;
  }
  const isNarrowScreen = width < 820;
  let boardWidth = Math.min(width * 0.6, (contentBottom - contentTop) * 1.08);
  let boardHeight = contentBottom - contentTop;
  let boardLeft = Math.max(10, width / 2 - boardWidth - 20);
  let boardTop = contentTop;
  let panelLeft = boardLeft + boardWidth + 30;
  let panelTop = contentTop + 20;
  let panelWidth = Math.min(340, width - panelLeft - 14);
  if (isNarrowScreen) {
    boardLeft = 10;
    boardWidth = width - 20;
    boardHeight = Math.min(boardWidth * 0.92, (contentBottom - contentTop) * 0.62);
    panelLeft = 14;
    panelTop = boardTop + boardHeight + 6;
    panelWidth = width - 28;
  }
  const hexScale = Math.min(boardWidth / 10.4, boardHeight / 9.8);
  const boardCenterX = boardLeft + boardWidth / 2;
  const boardCenterY = boardTop + boardHeight / 2;
  noStroke();
  fill("#d6e6f2");
  ellipse(boardCenterX, boardCenterY, hexScale * 10.2, hexScale * 9.6);
  for (let hexIndex = 0; hexIndex < geometry.numHexes; hexIndex++) {
    fill(catanResourceColors[board.hexRes[hexIndex]]);
    stroke("#f7f4ea");
    strokeWeight(Math.max(1.5, hexScale * 0.06));
    beginShape();
    for (const vertexIndex of geometry.hexVerts[hexIndex]) {
      vertex(boardCenterX + geometry.vertexPos[vertexIndex][0] * hexScale, boardCenterY + geometry.vertexPos[vertexIndex][1] * hexScale);
    }
    endShape(CLOSE);
    const hexNumber = board.hexNum[hexIndex];
    if (hexNumber > 0) {
      const tokenX = boardCenterX + geometry.hexCenter[hexIndex][0] * hexScale;
      const tokenY = boardCenterY + geometry.hexCenter[hexIndex][1] * hexScale;
      noStroke();
      fill("#fbf7ec");
      circle(tokenX, tokenY, hexScale * 0.58);
      fill(hexNumber === 6 || hexNumber === 8 ? "#b3261e" : "#20242b");
      textAlign(CENTER, CENTER);
      textStyle(BOLD);
      textSize(Math.max(9, hexScale * 0.27));
      text(String(hexNumber), tokenX, tokenY);
      textStyle(NORMAL);
    }
  }
  for (const port of board.ports) {
    const firstVertex = geometry.vertexPos[geometry.edgeVerts[port.edge][0]];
    const secondVertex = geometry.vertexPos[geometry.edgeVerts[port.edge][1]];
    const middleX = (firstVertex[0] + secondVertex[0]) / 2;
    const middleY = (firstVertex[1] + secondVertex[1]) / 2;
    const middleLength = Math.sqrt(middleX * middleX + middleY * middleY);
    const labelX = boardCenterX + (middleX + (middleX / middleLength) * 0.5) * hexScale;
    const labelY = boardCenterY + (middleY + (middleY / middleLength) * 0.5) * hexScale;
    stroke("#8a94a0");
    strokeWeight(1.2);
    line(boardCenterX + firstVertex[0] * hexScale, boardCenterY + firstVertex[1] * hexScale, labelX, labelY);
    line(boardCenterX + secondVertex[0] * hexScale, boardCenterY + secondVertex[1] * hexScale, labelX, labelY);
    fill(port.type === CatanEngine.PORT_GENERIC ? "#ffffff" : catanResourceColors[port.type]);
    circle(labelX, labelY, hexScale * 0.36);
  }
  for (let edgeIndex = 0; edgeIndex < geometry.numEdges; edgeIndex++) {
    const roadOwner = gameState.eOwner[edgeIndex];
    if (roadOwner < 0) {
      continue;
    }
    const roadStart = geometry.vertexPos[geometry.edgeVerts[edgeIndex][0]];
    const roadEnd = geometry.vertexPos[geometry.edgeVerts[edgeIndex][1]];
    const startX = boardCenterX + (roadStart[0] * 0.88 + roadEnd[0] * 0.12) * hexScale;
    const startY = boardCenterY + (roadStart[1] * 0.88 + roadEnd[1] * 0.12) * hexScale;
    const endX = boardCenterX + (roadEnd[0] * 0.88 + roadStart[0] * 0.12) * hexScale;
    const endY = boardCenterY + (roadEnd[1] * 0.88 + roadStart[1] * 0.12) * hexScale;
    stroke("#ffffff");
    strokeWeight(hexScale * 0.2);
    line(startX, startY, endX, endY);
    stroke(catanPlayerColors[roadOwner]);
    strokeWeight(hexScale * 0.12);
    line(startX, startY, endX, endY);
  }
  for (let vertexIndex = 0; vertexIndex < geometry.numVerts; vertexIndex++) {
    const buildingOwner = gameState.vOwner[vertexIndex];
    if (buildingOwner < 0) {
      continue;
    }
    const buildingX = boardCenterX + geometry.vertexPos[vertexIndex][0] * hexScale;
    const buildingY = boardCenterY + geometry.vertexPos[vertexIndex][1] * hexScale;
    stroke("#ffffff");
    strokeWeight(Math.max(1.2, hexScale * 0.04));
    fill(catanPlayerColors[buildingOwner]);
    if (gameState.vLevel[vertexIndex] === 2) {
      rect(buildingX - hexScale * 0.21, buildingY - hexScale * 0.21, hexScale * 0.42, hexScale * 0.42, 2);
    } else {
      triangle(buildingX - hexScale * 0.16, buildingY + hexScale * 0.14, buildingX + hexScale * 0.16, buildingY + hexScale * 0.14, buildingX, buildingY - hexScale * 0.17);
    }
  }
  const robberX = boardCenterX + (geometry.hexCenter[gameState.robber][0] + 0.38) * hexScale;
  const robberY = boardCenterY + (geometry.hexCenter[gameState.robber][1] - 0.32) * hexScale;
  stroke("#ffffff");
  strokeWeight(1.5);
  fill("#1f232a");
  circle(robberX, robberY, hexScale * 0.3);
  const bodyTextSize = isNarrowScreen ? 15 : 16;
  const lineHeight = bodyTextSize * 1.4;
  let cursorY = panelTop;
  noStroke();
  textAlign(LEFT, TOP);
  textSize(bodyTextSize + 2);
  textStyle(BOLD);
  fill("#15181d");
  const gameIsInOpening = gameState.phase === CatanEngine.PHASE_SETUP;
  let headerText = "Turn " + gameState.turn + " · " + catanPlayerNames[gameState.cur] + " to move";
  if (gameIsInOpening) {
    headerText = "Opening " + (gameState.setupStep + 1) + " of 8 · " + catanPlayerNames[gameState.cur] + " to place";
  }
  if (gameState.phase === CatanEngine.PHASE_OVER) {
    headerText = gameState.winner >= 0 ? catanPlayerNames[gameState.winner] + " wins" : "Draw at the turn cap";
  }
  text(headerText, panelLeft, cursorY);
  const headerHoverLines = ["Recent events"];
  headerHoverLines.push("First player: " + catanPlayerNames[catanFirstPlayer] + " (set by the seed).");
  if (gameIsInOpening) {
    headerHoverLines.push("Opening: each player places a settlement and a road in turn order, then again in reverse order.");
    headerHoverLines.push("Second settlement: pays 1 card from each hex it touches.");
  }
  const recentEvents = catanCurrentGame.log.slice(-7).reverse();
  for (const recentEvent of recentEvents) {
    headerHoverLines.push("t" + recentEvent.turn + "  " + catanReadableText(recentEvent.text));
  }
  if (recentEvents.length === 0) {
    headerHoverLines.push("Nothing yet: press Step Turn or Play to place the first settlement.");
  }
  if (catanLastStepDurationMillis > 0) {
    headerHoverLines.push("Last turn took " + Math.round(catanLastStepDurationMillis) + " ms to compute.");
  }
  catanPanelHoverRegions.push({ left: panelLeft, top: cursorY, width: textWidth(headerText), height: lineHeight, lines: headerHoverLines });
  textStyle(NORMAL);
  cursorY = cursorY + lineHeight * 1.5;
  const playerColumns = isNarrowScreen ? 2 : 1;
  const playerRowHeight = isNarrowScreen ? 34 : 36;
  const playerCellWidth = (panelWidth - (playerColumns - 1) * 8) / playerColumns;
  for (let playerIndex = 0; playerIndex < 4; playerIndex++) {
    const cellX = panelLeft + (playerIndex % playerColumns) * (playerCellWidth + 8);
    const cellY = cursorY + Math.floor(playerIndex / playerColumns) * (playerRowHeight + 6);
    const isActivePlayer = gameState.cur === playerIndex && gameState.phase !== CatanEngine.PHASE_OVER;
    noStroke();
    fill(isActivePlayer ? "#f2d785" : "#f3f4f6");
    rect(cellX, cellY, playerCellWidth, playerRowHeight, 6);
    fill(catanPlayerColors[playerIndex]);
    rect(cellX, cellY, 6, playerRowHeight, 6, 0, 0, 6);
    fill("#15181d");
    textAlign(LEFT, CENTER);
    textStyle(BOLD);
    textSize(bodyTextSize);
    text(catanPlayerNames[playerIndex], cellX + 14, cellY + playerRowHeight / 2);
    textAlign(RIGHT, CENTER);
    text(CatanEngine.victoryPoints(gameState, playerIndex) + " VP", cellX + playerCellWidth - 10, cellY + playerRowHeight / 2);
    textStyle(NORMAL);
    const handCounts = [];
    let handTotal = 0;
    for (let resourceIndex = 0; resourceIndex < 5; resourceIndex++) {
      const cardCount = Math.round(gameState.hand[playerIndex * 5 + resourceIndex]);
      handCounts.push(catanResourceNames[resourceIndex].toLowerCase() + " " + cardCount);
      handTotal = handTotal + cardCount;
    }
    const playerRates = CatanEngine.bankRates(gameState, playerIndex);
    const playerPortNotes = [];
    for (let resourceIndex = 0; resourceIndex < 5; resourceIndex++) {
      if (playerRates[resourceIndex] < 4) {
        playerPortNotes.push(catanResourceNames[resourceIndex].toLowerCase() + " " + playerRates[resourceIndex] + ":1");
      }
    }
    const playerHoverLines = [catanPlayerNames[playerIndex] + ": " + catanPlayerDescriptions[playerIndex]];
    playerHoverLines.push("Hand (" + handTotal + " cards): " + handCounts.join(", "));
    playerHoverLines.push("Longest road: " + gameState.roadLen[playerIndex] + (gameState.lrHolder === playerIndex ? " (holds the +2 VP card)" : ""));
    playerHoverLines.push(playerPortNotes.length > 0 ? "Trade rates: " + playerPortNotes.join(", ") : "Trades with the bank at 4:1");
    catanPanelHoverRegions.push({ left: cellX, top: cellY, width: playerCellWidth, height: playerRowHeight, lines: playerHoverLines });
  }
  cursorY = cursorY + Math.ceil(4 / playerColumns) * (playerRowHeight + 6) + lineHeight * 0.8;
  let latestBlueDecision = null;
  for (const decision of catanCurrentGame.decisions) {
    if (decision.player === 0 && decision.info && decision.info.explain) {
      latestBlueDecision = decision;
    }
  }
  textAlign(LEFT, TOP);
  textStyle(BOLD);
  textSize(bodyTextSize);
  fill("#025373");
  const showOpeningPick = latestBlueDecision === null && catanBlueOpeningPicks.length > 0;
  const decisionHeading = showOpeningPick ? "Blue's opening" : "Blue's last plan";
  text(decisionHeading, panelLeft, cursorY);
  textStyle(NORMAL);
  const mpcExplanationLines = ["Blue is a model predictive controller.", "Each turn it simulates the next N rounds over 8 sampled dice sequences,", "assumes every opponent plays its own best move, picks the plan", "with the best expected outcome, plays only that plan, and re-plans next turn.", "Its score W = its own position value minus the strongest rival's.", "Opening: the same idea over the draft. It tries its 12 best-looking spots, lets each rival answer with its own best spot two picks deep, fills the rest greedily, and keeps the spot with the best W."];
  catanPanelHoverRegions.push({ left: panelLeft, top: cursorY, width: textWidth(decisionHeading) + 20, height: lineHeight, lines: mpcExplanationLines });
  cursorY = cursorY + lineHeight;
  fill("#15181d");
  if (showOpeningPick) {
    const latestOpeningPick = catanBlueOpeningPicks[catanBlueOpeningPicks.length - 1];
    const openingPickText = "Settlement on " + CatanEngine.vertexLabel(board, latestOpeningPick.vertex) + " (pick " + catanBlueOpeningPicks.length + " of 2)";
    text(openingPickText, panelLeft, cursorY, panelWidth, lineHeight * 2);
    const openingIsHovered = mouseX >= panelLeft && mouseX <= panelLeft + panelWidth && mouseY >= cursorY && mouseY <= cursorY + lineHeight * 2;
    if (openingIsHovered) {
      noFill();
      stroke("#f2d785");
      strokeWeight(Math.max(3, hexScale * 0.12));
      circle(boardCenterX + geometry.vertexPos[latestOpeningPick.vertex][0] * hexScale, boardCenterY + geometry.vertexPos[latestOpeningPick.vertex][1] * hexScale, hexScale * 0.75);
      if (latestOpeningPick.edge >= 0) {
        const openingRoadStart = geometry.vertexPos[geometry.edgeVerts[latestOpeningPick.edge][0]];
        const openingRoadEnd = geometry.vertexPos[geometry.edgeVerts[latestOpeningPick.edge][1]];
        circle(boardCenterX + ((openingRoadStart[0] + openingRoadEnd[0]) / 2) * hexScale, boardCenterY + ((openingRoadStart[1] + openingRoadEnd[1]) / 2) * hexScale, hexScale * 0.75);
      }
      noStroke();
      fill("#15181d");
    }
    const openingHoverLines = ["Why this spot", "Blue searched its 12 best-looking spots against every rival's best reply and kept the one with the best W.", "", "Quick score of the top spots (pips × scarcity, variety, ports):"];
    let chosenSpotIsListed = false;
    for (const rankedSpot of latestOpeningPick.quickRankedSpots) {
      const rankedSpotIsChosen = rankedSpot.v === latestOpeningPick.vertex;
      if (rankedSpotIsChosen) {
        chosenSpotIsListed = true;
      }
      openingHoverLines.push((rankedSpotIsChosen ? "▶ " : "   ") + rankedSpot.score.toFixed(1) + "   " + CatanEngine.vertexLabel(board, rankedSpot.v));
    }
    if (chosenSpotIsListed === false) {
      openingHoverLines.push("▶ Blue's spot ranks lower on the quick score: the search found it holds up better once rivals reply.");
    }
    openingHoverLines.push("");
    openingHoverLines.push("Gold rings mark the settlement and road. Took " + latestOpeningPick.millisTaken + " ms.");
    catanPanelHoverRegions.push({ left: panelLeft, top: cursorY, width: panelWidth, height: lineHeight * 2, lines: openingHoverLines });
  } else if (latestBlueDecision === null) {
    fill("#4a525d");
    text("None yet. Hover here for how Blue thinks.", panelLeft, cursorY, panelWidth, lineHeight * 2);
    catanPanelHoverRegions.push({ left: panelLeft, top: cursorY, width: panelWidth, height: lineHeight * 2, lines: mpcExplanationLines });
  } else {
    const explanation = latestBlueDecision.info.explain;
    let bankTradeCount = 0;
    let roadCount = 0;
    let settlementCount = 0;
    let cityCount = 0;
    for (const plannedAction of latestBlueDecision.actions) {
      if (plannedAction.type === "bank") {
        bankTradeCount = bankTradeCount + 1;
      } else if (plannedAction.kind === "road") {
        roadCount = roadCount + 1;
      } else if (plannedAction.kind === "settlement") {
        settlementCount = settlementCount + 1;
      } else if (plannedAction.kind === "city") {
        cityCount = cityCount + 1;
      }
    }
    const planParts = [];
    if (bankTradeCount > 0) {
      planParts.push("trade with the bank");
    }
    if (cityCount > 0) {
      planParts.push(cityCount === 1 ? "build a city" : "build " + cityCount + " cities");
    }
    if (settlementCount > 0) {
      planParts.push(settlementCount === 1 ? "build a settlement" : "build " + settlementCount + " settlements");
    }
    if (roadCount > 0) {
      planParts.push(roadCount === 1 ? "build a road" : "build " + roadCount + " roads");
    }
    let chosenPlanText = planParts.length > 0 ? planParts.join(", then ") : "save cards for later";
    chosenPlanText = chosenPlanText.charAt(0).toUpperCase() + chosenPlanText.slice(1) + " (turn " + latestBlueDecision.turn + ")";
    text(chosenPlanText, panelLeft, cursorY, panelWidth, lineHeight * 2);
    const planIsHovered = mouseX >= panelLeft && mouseX <= panelLeft + panelWidth && mouseY >= cursorY && mouseY <= cursorY + lineHeight * 2;
    if (planIsHovered) {
      noFill();
      stroke("#f2d785");
      strokeWeight(Math.max(3, hexScale * 0.12));
      for (const plannedAction of latestBlueDecision.actions) {
        if (plannedAction.type !== "build") {
          continue;
        }
        if (plannedAction.kind === "road") {
          const plannedStart = geometry.vertexPos[geometry.edgeVerts[plannedAction.at][0]];
          const plannedEnd = geometry.vertexPos[geometry.edgeVerts[plannedAction.at][1]];
          circle(boardCenterX + ((plannedStart[0] + plannedEnd[0]) / 2) * hexScale, boardCenterY + ((plannedStart[1] + plannedEnd[1]) / 2) * hexScale, hexScale * 0.75);
        } else {
          circle(boardCenterX + geometry.vertexPos[plannedAction.at][0] * hexScale, boardCenterY + geometry.vertexPos[plannedAction.at][1] * hexScale, hexScale * 0.75);
        }
      }
      noStroke();
      fill("#15181d");
    }
    const decisionHoverLines = ["Why this plan", catanReadableText(explanation.sentence), "", "Plans considered on turn " + latestBlueDecision.turn + " (expected W at the horizon):"];
    for (let candidateIndex = 0; candidateIndex < Math.min(6, explanation.candidates.length); candidateIndex++) {
      const candidate = explanation.candidates[candidateIndex];
      decisionHoverLines.push((candidate.chosen ? "▶ " : "   ") + (candidate.value >= 0 ? "+" : "") + candidate.value.toFixed(2) + "   " + catanReadableText(candidate.label));
    }
    decisionHoverLines.push("");
    decisionHoverLines.push("Gold rings mark what Blue built. Looked " + explanation.effectiveN + (explanation.effectiveN === 1 ? " round" : " rounds") + " ahead, " + explanation.nodes + " positions searched, " + explanation.timeMs + " ms.");
    catanPanelHoverRegions.push({ left: panelLeft, top: cursorY, width: panelWidth, height: lineHeight * 2, lines: decisionHoverLines });
  }
  noStroke();
  if (catanIsThinking) {
    textSize(bodyTextSize + 2);
    textStyle(BOLD);
    const thinkingBoxWidth = textWidth("Blue is thinking...") + 36;
    fill(255);
    stroke(0);
    strokeWeight(3);
    rect(boardCenterX - thinkingBoxWidth / 2, boardCenterY - 24, thinkingBoxWidth, 48, 12);
    noStroke();
    fill("#025373");
    textAlign(CENTER, CENTER);
    text("Blue is thinking...", boardCenterX, boardCenterY);
  }
  fill("#5a626c");
  textAlign(LEFT, TOP);
  textStyle(NORMAL);
  textSize(bodyTextSize - 1);
  text(isNarrowScreen ? "Tap anything for details." : "Hover over anything for details.", panelLeft, cursorY + lineHeight * 2.6);
  let hoverLines = null;
  let hoveredPanelRegion = null;
  for (const hoverRegion of catanPanelHoverRegions) {
    if (mouseX >= hoverRegion.left && mouseX <= hoverRegion.left + hoverRegion.width && mouseY >= hoverRegion.top && mouseY <= hoverRegion.top + hoverRegion.height) {
      hoverLines = hoverRegion.lines;
      hoveredPanelRegion = hoverRegion;
    }
  }
  if (hoverLines === null) {
    const boardMouseX = (mouseX - boardCenterX) / hexScale;
    const boardMouseY = (mouseY - boardCenterY) / hexScale;
    for (const port of board.ports) {
      const firstVertex = geometry.vertexPos[geometry.edgeVerts[port.edge][0]];
      const secondVertex = geometry.vertexPos[geometry.edgeVerts[port.edge][1]];
      const middleX = (firstVertex[0] + secondVertex[0]) / 2;
      const middleY = (firstVertex[1] + secondVertex[1]) / 2;
      const middleLength = Math.sqrt(middleX * middleX + middleY * middleY);
      const labelX = middleX + (middleX / middleLength) * 0.5;
      const labelY = middleY + (middleY / middleLength) * 0.5;
      if (Math.hypot(boardMouseX - labelX, boardMouseY - labelY) < 0.25) {
        const portUsers = [];
        for (const portVertex of geometry.edgeVerts[port.edge]) {
          if (gameState.vOwner[portVertex] >= 0) {
            portUsers.push(catanPlayerNames[gameState.vOwner[portVertex]]);
          }
        }
        if (port.type === CatanEngine.PORT_GENERIC) {
          hoverLines = ["3:1 port", "Trade 3 identical cards for any 1 card."];
        } else {
          hoverLines = ["2:1 " + catanResourceNames[port.type].toLowerCase() + " port", "Trade 2 " + catanResourceNames[port.type].toLowerCase() + " for any 1 card."];
        }
        hoverLines.push(portUsers.length > 0 ? "Used by " + portUsers.join(" and ") : "Build a settlement on either end to use it.");
      }
    }
    if (hoverLines === null) {
      for (let vertexIndex = 0; vertexIndex < geometry.numVerts; vertexIndex++) {
        if (gameState.vOwner[vertexIndex] < 0) {
          continue;
        }
        if (Math.hypot(boardMouseX - geometry.vertexPos[vertexIndex][0], boardMouseY - geometry.vertexPos[vertexIndex][1]) < 0.24) {
          const collectsFrom = [];
          for (const touchingHex of geometry.vertHexes[vertexIndex]) {
            if (board.hexRes[touchingHex] !== CatanEngine.DESERT) {
              collectsFrom.push(catanResourceNames[board.hexRes[touchingHex]].toLowerCase() + " on " + board.hexNum[touchingHex] + (touchingHex === gameState.robber ? " (robbed)" : ""));
            }
          }
          const isCity = gameState.vLevel[vertexIndex] === 2;
          hoverLines = [catanPlayerNames[gameState.vOwner[vertexIndex]] + " " + (isCity ? "city (2 VP)" : "settlement (1 VP)"), "Collects " + (isCity ? "2 cards" : "1 card") + " from: " + (collectsFrom.length > 0 ? collectsFrom.join(", ") : "nothing")];
        }
      }
    }
    if (hoverLines === null) {
      for (let edgeIndex = 0; edgeIndex < geometry.numEdges; edgeIndex++) {
        const roadOwner = gameState.eOwner[edgeIndex];
        if (roadOwner < 0) {
          continue;
        }
        const roadStart = geometry.vertexPos[geometry.edgeVerts[edgeIndex][0]];
        const roadEnd = geometry.vertexPos[geometry.edgeVerts[edgeIndex][1]];
        const segmentX = roadEnd[0] - roadStart[0];
        const segmentY = roadEnd[1] - roadStart[1];
        const projection = Math.max(0, Math.min(1, ((boardMouseX - roadStart[0]) * segmentX + (boardMouseY - roadStart[1]) * segmentY) / (segmentX * segmentX + segmentY * segmentY)));
        const distanceToRoad = Math.hypot(boardMouseX - (roadStart[0] + projection * segmentX), boardMouseY - (roadStart[1] + projection * segmentY));
        if (distanceToRoad < 0.1 && projection > 0.15 && projection < 0.85) {
          hoverLines = [catanPlayerNames[roadOwner] + " road", catanPlayerNames[roadOwner] + "'s longest road: " + gameState.roadLen[roadOwner] + (gameState.lrHolder === roadOwner ? " (holds the +2 VP card)" : " (needs 5 and the most to earn +2 VP)")];
        }
      }
    }
    if (hoverLines === null) {
      for (let hexIndex = 0; hexIndex < geometry.numHexes; hexIndex++) {
        if (Math.hypot(boardMouseX - geometry.hexCenter[hexIndex][0], boardMouseY - geometry.hexCenter[hexIndex][1]) < 0.82) {
          const hexResource = board.hexRes[hexIndex];
          const hexNumber = board.hexNum[hexIndex];
          if (hexResource === CatanEngine.DESERT) {
            hoverLines = ["Desert", "Produces nothing."];
          } else {
            const waysToRoll = CatanEngine.PIPS[hexNumber];
            hoverLines = [catanResourceNames[hexResource] + " " + hexNumber, "Produces when " + hexNumber + " is rolled: " + waysToRoll + "/36 (" + Math.round((100 * waysToRoll) / 36) + "% per roll)"];
            const producers = [];
            for (const hexVertex of geometry.hexVerts[hexIndex]) {
              if (gameState.vOwner[hexVertex] >= 0) {
                producers.push(catanPlayerNames[gameState.vOwner[hexVertex]] + (gameState.vLevel[hexVertex] === 2 ? " (city)" : ""));
              }
            }
            hoverLines.push(producers.length > 0 ? "Paid to: " + producers.join(", ") : "Nobody builds here yet.");
          }
          if (hexIndex === gameState.robber) {
            hoverLines.push("The robber sits here: this hex produces nothing until it moves.");
          }
        }
      }
    }
  }
  if (hoverLines !== null) {
    const tooltipTextSize = isNarrowScreen ? 14 : 14;
    const tooltipLineHeight = tooltipTextSize * 1.4;
    const tooltipMaximumWidth = Math.min(isNarrowScreen ? width - 20 : 560, width - 20);
    textSize(tooltipTextSize);
    textStyle(NORMAL);
    const wrappedLines = [];
    const wrappedLineIsHeading = [];
    for (let hoverLineIndex = 0; hoverLineIndex < hoverLines.length; hoverLineIndex++) {
      textStyle(hoverLineIndex === 0 ? BOLD : NORMAL);
      const words = hoverLines[hoverLineIndex].split(" ");
      let currentLine = "";
      for (const word of words) {
        const candidateLine = currentLine === "" ? word : currentLine + " " + word;
        if (textWidth(candidateLine) > tooltipMaximumWidth - 32 && currentLine !== "") {
          wrappedLines.push(currentLine);
          wrappedLineIsHeading.push(hoverLineIndex === 0);
          currentLine = hoverLineIndex === 0 ? word : "    " + word;
        } else {
          currentLine = candidateLine;
        }
      }
      wrappedLines.push(currentLine);
      wrappedLineIsHeading.push(hoverLineIndex === 0);
    }
    let tooltipWidth = 0;
    for (let wrappedIndex = 0; wrappedIndex < wrappedLines.length; wrappedIndex++) {
      textStyle(wrappedLineIsHeading[wrappedIndex] ? BOLD : NORMAL);
      tooltipWidth = Math.max(tooltipWidth, textWidth(wrappedLines[wrappedIndex]) + 32);
    }
    const tooltipHeight = wrappedLines.length * tooltipLineHeight + 16;
    let tooltipLeft = mouseX + 16;
    let tooltipTop = mouseY + 16;
    if (hoveredPanelRegion !== null && !isNarrowScreen) {
      tooltipLeft = Math.min(hoveredPanelRegion.left, width - tooltipWidth - 8);
      tooltipTop = hoveredPanelRegion.top + hoveredPanelRegion.height + 4;
    }
    if (tooltipLeft + tooltipWidth > width - 8) {
      tooltipLeft = Math.max(8, mouseX - tooltipWidth - 16);
    }
    if (isNarrowScreen) {
      tooltipLeft = (width - tooltipWidth) / 2;
    }
    if (tooltipTop + tooltipHeight > height - 8) {
      tooltipTop = Math.max(8, mouseY - tooltipHeight - 16);
    }
    stroke("#025373");
    strokeWeight(2);
    fill(255, 255, 255, 245);
    rect(tooltipLeft, tooltipTop, tooltipWidth, tooltipHeight, 8);
    noStroke();
    textAlign(LEFT, TOP);
    for (let lineIndex = 0; lineIndex < wrappedLines.length; lineIndex++) {
      const lineText = wrappedLines[lineIndex];
      const lineX = tooltipLeft + 12;
      const lineY = tooltipTop + 8 + lineIndex * tooltipLineHeight;
      const labelEnd = lineText.indexOf(": ");
      if (wrappedLineIsHeading[lineIndex]) {
        fill("#025373");
        textStyle(BOLD);
        text(lineText, lineX, lineY);
      } else if (labelEnd > 0 && labelEnd < 24 && !lineText.startsWith(" ")) {
        const labelText = lineText.slice(0, labelEnd + 1);
        fill("#15181d");
        textStyle(BOLD);
        text(labelText, lineX, lineY);
        const labelWidth = textWidth(labelText + " ");
        textStyle(NORMAL);
        text(lineText.slice(labelEnd + 2), lineX + labelWidth, lineY);
      } else {
        fill("#15181d");
        textStyle(NORMAL);
        text(lineText, lineX, lineY);
      }
    }
    textStyle(NORMAL);
  }
}
