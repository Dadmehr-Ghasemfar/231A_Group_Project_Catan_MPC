// catan.js: Catan rules and a model predictive controller (MPC) that plays it.
// ME C231A / EE C220B final project, Fall 2026.
//
// Used by watch.html, play.html (browser) and benchmark.js (node).
// The math behind it is in ABOUT.md. Short version:
//   state x      every player's cards, buildings and roads, and the robber
//   input u      one turn plan: bank trades + builds (or "save")
//   disturbance  the dice, and what the opponents do
//   cost J       p(x_N) = (best rival's value) - (my value) after N rounds; lower is better
//   MPC          each turn, try every plan, look N rounds ahead, play the best plan, repeat

(function (root) {
  'use strict';

  // ---------------------------------------------------------------- random numbers
  // Seeded, so the same seed gives the same board and dice every time.

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashInts() {
    let h = 0x811C9DC5;
    for (let i = 0; i < arguments.length; i++) {
      const x = arguments[i] | 0;
      h = Math.imul(h ^ (x & 0xFFFF), 0x01000193);
      h = Math.imul(h ^ (x >>> 16), 0x01000193);
    }
    h ^= h >>> 13;
    h = Math.imul(h, 0x5BD1E995);
    h ^= h >>> 15;
    return h >>> 0;
  }

  function randInt(rng, n) {
    return Math.floor(rng() * n);
  }

  function shuffle(rng, list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = randInt(rng, i + 1);
      const tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function rollDice(rng) {
    return randInt(rng, 6) + 1 + randInt(rng, 6) + 1;
  }

  // ---------------------------------------------------------------- constants

  const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
  const WOOD = 0, BRICK = 1, SHEEP = 2, WHEAT = 3, ORE = 4, DESERT = 5;
  const COST = {
    road: [1, 1, 0, 0, 0],
    settlement: [1, 1, 1, 1, 0],
    city: [0, 0, 0, 2, 3]
  };
  const PIECES = { road: 15, settlement: 5, city: 4 };
  const PIPS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];   // dots under each number
  const P_ROLL = PIPS.map(function (n) { return n / 36; });  // probability of each dice sum
  const BANK_START = 19;
  const PORT_ANY = 5;  // a 3:1 port; ports 0..4 are 2:1 for that resource
  const WIN_VP = 10;
  const MAX_TURNS = 400;

  // ---------------------------------------------------------------- board geometry
  // 19 hexes, 54 corners (where settlements go), 72 edges (where roads go).

  function buildGeometry() {
    const rows = [[-2, [0, 1, 2]], [-1, [-1, 0, 1, 2]], [0, [-2, -1, 0, 1, 2]], [1, [-2, -1, 0, 1]], [2, [-2, -1, 0]]];
    const hexes = [];
    for (const row of rows) {
      for (const q of row[1]) {
        hexes.push({ q: q, r: row[0] });
      }
    }
    const hexCenter = hexes.map(function (h) { return [Math.sqrt(3) * (h.q + h.r / 2), 1.5 * h.r]; });
    const vertexPos = [];
    const vertexIndex = new Map();
    const hexVerts = [];
    for (let h = 0; h < hexes.length; h++) {
      const corners = [];
      for (let k = 0; k < 6; k++) {
        const angle = Math.PI / 180 * (60 * k - 90);
        const x = hexCenter[h][0] + Math.cos(angle);
        const y = hexCenter[h][1] + Math.sin(angle);
        const key = Math.round(x * 1000) + ',' + Math.round(y * 1000);
        if (!vertexIndex.has(key)) {
          vertexIndex.set(key, vertexPos.length);
          vertexPos.push([x, y]);
        }
        corners.push(vertexIndex.get(key));
      }
      hexVerts.push(corners);
    }
    const edgeVerts = [];
    const edgeIndex = new Map();
    const hexEdges = [];
    for (let h = 0; h < hexes.length; h++) {
      const sides = [];
      for (let k = 0; k < 6; k++) {
        const a = Math.min(hexVerts[h][k], hexVerts[h][(k + 1) % 6]);
        const b = Math.max(hexVerts[h][k], hexVerts[h][(k + 1) % 6]);
        const key = a + '-' + b;
        if (!edgeIndex.has(key)) {
          edgeIndex.set(key, edgeVerts.length);
          edgeVerts.push([a, b]);
        }
        sides.push(edgeIndex.get(key));
      }
      hexEdges.push(sides);
    }
    const vertHexes = vertexPos.map(function () { return []; });
    const vertVerts = vertexPos.map(function () { return []; });
    const vertEdges = vertexPos.map(function () { return []; });
    for (let h = 0; h < hexes.length; h++) {
      for (const v of hexVerts[h]) {
        vertHexes[v].push(h);
      }
    }
    for (let e = 0; e < edgeVerts.length; e++) {
      const a = edgeVerts[e][0];
      const b = edgeVerts[e][1];
      vertVerts[a].push(b);
      vertVerts[b].push(a);
      vertEdges[a].push(e);
      vertEdges[b].push(e);
    }
    const hexNeighbors = hexes.map(function (h, i) {
      const list = [];
      for (let g = 0; g < hexes.length; g++) {
        const dq = hexes[g].q - h.q;
        const dr = hexes[g].r - h.r;
        if (g !== i && Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) === 1) {
          list.push(g);
        }
      }
      return list;
    });
    // ports sit on 9 of the coastal edges, spaced around the island
    const sidesPerEdge = new Array(edgeVerts.length).fill(0);
    for (const sides of hexEdges) {
      for (const e of sides) {
        sidesPerEdge[e] += 1;
      }
    }
    const coast = [];
    for (let e = 0; e < edgeVerts.length; e++) {
      if (sidesPerEdge[e] === 1) {
        const a = vertexPos[edgeVerts[e][0]];
        const b = vertexPos[edgeVerts[e][1]];
        coast.push({ edge: e, angle: Math.atan2((a[1] + b[1]) / 2, (a[0] + b[0]) / 2) });
      }
    }
    coast.sort(function (p, q) { return p.angle - q.angle; });
    const portEdges = [0, 3, 7, 10, 13, 17, 20, 23, 27].map(function (i) { return coast[i].edge; });
    return {
      numHexes: hexes.length, numVerts: vertexPos.length, numEdges: edgeVerts.length,
      hexCenter: hexCenter, vertexPos: vertexPos, hexVerts: hexVerts, edgeVerts: edgeVerts,
      vertHexes: vertHexes, vertVerts: vertVerts, vertEdges: vertEdges, hexNeighbors: hexNeighbors, portEdges: portEdges
    };
  }

  const GEO = buildGeometry();

  // ---------------------------------------------------------------- the board (fixed parameters, not state)

  function makeBoard(seed) {
    const rng = mulberry32(hashInts(seed, 0));
    const resourcePool = [0, 0, 0, 0, 2, 2, 2, 2, 3, 3, 3, 3, 1, 1, 1, 4, 4, 4, DESERT];
    const numberPool = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
    const portPool = [PORT_ANY, PORT_ANY, PORT_ANY, PORT_ANY, WOOD, BRICK, SHEEP, WHEAT, ORE];
    for (let attempt = 0; attempt < 10000; attempt++) {
      const hexRes = shuffle(rng, resourcePool.slice());
      const numbers = shuffle(rng, numberPool.slice());
      const hexNum = [];
      let next = 0;
      for (let h = 0; h < GEO.numHexes; h++) {
        hexNum.push(hexRes[h] === DESERT ? 0 : numbers[next++]);
      }
      if (redNumbersTouch(hexNum)) {
        continue;  // standard rule: no 6 or 8 next to another 6 or 8
      }
      const portTypes = shuffle(rng, portPool.slice());
      const portOfVertex = new Int8Array(GEO.numVerts).fill(-1);
      const ports = [];
      for (let i = 0; i < 9; i++) {
        ports.push({ edge: GEO.portEdges[i], type: portTypes[i] });
        for (const v of GEO.edgeVerts[GEO.portEdges[i]]) {
          portOfVertex[v] = portTypes[i];
        }
      }
      return { hexRes: hexRes, hexNum: hexNum, ports: ports, portOfVertex: portOfVertex, desertHex: hexRes.indexOf(DESERT) };
    }
    throw new Error('no legal board');
  }

  function redNumbersTouch(hexNum) {
    for (let h = 0; h < GEO.numHexes; h++) {
      if (hexNum[h] !== 6 && hexNum[h] !== 8) {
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

  function vertexPips(board, v) {
    let total = 0;
    for (const h of GEO.vertHexes[v]) {
      total += PIPS[board.hexNum[h]];
    }
    return total;
  }

  function spotName(board, v) {
    const parts = GEO.vertHexes[v].map(function (h) {
      return board.hexRes[h] === DESERT ? 'desert' : RESOURCES[board.hexRes[h]] + ' ' + board.hexNum[h];
    });
    const port = board.portOfVertex[v];
    if (port === PORT_ANY) {
      parts.push('3:1 port');
    } else if (port >= 0) {
      parts.push(RESOURCES[port] + ' port');
    }
    return parts.join(', ');
  }

  function roadName(board, e) {
    const a = GEO.edgeVerts[e][0];
    const b = GEO.edgeVerts[e][1];
    const shared = GEO.vertHexes[a].filter(function (h) { return GEO.vertHexes[b].indexOf(h) >= 0; });
    return 'road beside ' + shared.map(function (h) {
      return board.hexRes[h] === DESERT ? 'the desert' : RESOURCES[board.hexRes[h]] + ' ' + board.hexNum[h];
    }).join(' and ');
  }

  // ---------------------------------------------------------------- state x

  function newState(board, numPlayers, firstPlayer) {
    return {
      board: board,
      nP: numPlayers,
      first: firstPlayer || 0,
      phase: 'opening',          // 'opening', 'main' or 'over'
      openingStep: 0,            // which of the 2*nP opening picks is next
      cur: firstPlayer || 0,     // whose turn it is
      turn: 0,
      robber: board.desertHex,
      hand: new Float64Array(numPlayers * 5),   // cards: hand[p*5 + r]
      bank: new Float64Array(5).fill(BANK_START),
      owner: new Int8Array(GEO.numVerts).fill(-1),   // who built on each corner
      level: new Int8Array(GEO.numVerts),            // 1 settlement, 2 city
      road: new Int8Array(GEO.numEdges).fill(-1),    // who owns each road
      roadsLeft: new Int8Array(numPlayers).fill(PIECES.road),
      settlementsLeft: new Int8Array(numPlayers).fill(PIECES.settlement),
      citiesLeft: new Int8Array(numPlayers).fill(PIECES.city),
      roadLength: new Int8Array(numPlayers),
      longestRoad: -1,           // who holds the Longest Road card
      winner: -1,
      lastRoll: 0
    };
  }

  function copyState(x) {
    return {
      board: x.board, nP: x.nP, first: x.first, phase: x.phase, openingStep: x.openingStep, cur: x.cur, turn: x.turn,
      robber: x.robber, hand: x.hand.slice(), bank: x.bank.slice(), owner: x.owner.slice(), level: x.level.slice(),
      road: x.road.slice(), roadsLeft: x.roadsLeft.slice(), settlementsLeft: x.settlementsLeft.slice(),
      citiesLeft: x.citiesLeft.slice(), roadLength: x.roadLength.slice(), longestRoad: x.longestRoad,
      winner: x.winner, lastRoll: x.lastRoll
    };
  }

  function stateKey(x) {
    return x.cur + '|' + x.robber + '|' + Array.from(x.hand, function (c) { return Math.round(c * 1000); }).join(',') +
      '|' + x.owner.join(',') + '|' + x.level.join('') + '|' + x.road.join(',');
  }

  function cards(x, p) {
    let total = 0;
    for (let r = 0; r < 5; r++) {
      total += x.hand[p * 5 + r];
    }
    return total;
  }

  function victoryPoints(x, p) {
    let vp = 0;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (x.owner[v] === p) {
        vp += x.level[v];
      }
    }
    return vp + (x.longestRoad === p ? 2 : 0);
  }

  // ---------------------------------------------------------------- rules: where you may build

  function spotIsFree(x, v) {
    if (x.owner[v] !== -1) {
      return false;
    }
    for (const w of GEO.vertVerts[v]) {
      if (x.owner[w] !== -1) {
        return false;   // distance rule: no neighbouring buildings
      }
    }
    return true;
  }

  function touchesOwnRoad(x, p, v) {
    return GEO.vertEdges[v].some(function (e) { return x.road[e] === p; });
  }

  function canAfford(x, p, cost) {
    for (let r = 0; r < 5; r++) {
      if (x.hand[p * 5 + r] < cost[r] - 1e-9) {
        return false;
      }
    }
    return true;
  }

  function legalSpots(x, p, kind) {
    const list = [];
    if (kind === 'settlement') {
      if (x.settlementsLeft[p] > 0) {
        for (let v = 0; v < GEO.numVerts; v++) {
          if (spotIsFree(x, v) && touchesOwnRoad(x, p, v)) {
            list.push(v);
          }
        }
      }
    } else if (kind === 'city') {
      if (x.citiesLeft[p] > 0) {
        for (let v = 0; v < GEO.numVerts; v++) {
          if (x.owner[v] === p && x.level[v] === 1) {
            list.push(v);
          }
        }
      }
    } else if (x.roadsLeft[p] > 0) {
      for (let e = 0; e < GEO.numEdges; e++) {
        if (x.road[e] === -1 && (roadEndConnects(x, p, GEO.edgeVerts[e][0], e) || roadEndConnects(x, p, GEO.edgeVerts[e][1], e))) {
          list.push(e);
        }
      }
    }
    return list;
  }

  function roadEndConnects(x, p, v, newEdge) {
    if (x.owner[v] === p) {
      return true;
    }
    if (x.owner[v] !== -1) {
      return false;   // an opponent's building blocks the road
    }
    return GEO.vertEdges[v].some(function (e) { return e !== newEdge && x.road[e] === p; });
  }

  function openingSpots(x) {
    const list = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (spotIsFree(x, v)) {
        list.push(v);
      }
    }
    return list;
  }

  // ---------------------------------------------------------------- rules: Longest Road

  function longestRoadOf(x, p) {
    const used = new Uint8Array(GEO.numEdges);
    let best = 0;
    function walk(v, length) {
      best = Math.max(best, length);
      if (length > 0 && x.owner[v] !== -1 && x.owner[v] !== p) {
        return;   // an opponent's building cuts the road
      }
      for (const e of GEO.vertEdges[v]) {
        if (x.road[e] === p && !used[e]) {
          used[e] = 1;
          walk(GEO.edgeVerts[e][0] === v ? GEO.edgeVerts[e][1] : GEO.edgeVerts[e][0], length + 1);
          used[e] = 0;
        }
      }
    }
    for (let e = 0; e < GEO.numEdges; e++) {
      if (x.road[e] === p) {
        walk(GEO.edgeVerts[e][0], 0);
        walk(GEO.edgeVerts[e][1], 0);
      }
    }
    return best;
  }

  function updateLongestRoad(x) {
    let longest = 0;
    for (let p = 0; p < x.nP; p++) {
      x.roadLength[p] = longestRoadOf(x, p);
      longest = Math.max(longest, x.roadLength[p]);
    }
    if (longest < 5) {
      x.longestRoad = -1;
    } else if (x.longestRoad < 0 || x.roadLength[x.longestRoad] < longest) {
      const leaders = [];
      for (let p = 0; p < x.nP; p++) {
        if (x.roadLength[p] === longest) {
          leaders.push(p);
        }
      }
      x.longestRoad = leaders.length === 1 ? leaders[0] : -1;   // a tie with no holder: nobody gets it
    }
  }

  // ---------------------------------------------------------------- rules: changing the state

  function pay(x, p, cost) {
    for (let r = 0; r < 5; r++) {
      x.hand[p * 5 + r] -= cost[r];
      x.bank[r] += cost[r];
    }
  }

  function checkWinner(x) {
    if (x.phase === 'main' && victoryPoints(x, x.cur) >= WIN_VP) {
      x.winner = x.cur;
      x.phase = 'over';
    }
  }

  function build(x, kind, at) {
    const p = x.cur;
    pay(x, p, COST[kind]);
    if (kind === 'road') {
      x.road[at] = p;
      x.roadsLeft[p] -= 1;
    } else if (kind === 'settlement') {
      x.owner[at] = p;
      x.level[at] = 1;
      x.settlementsLeft[p] -= 1;
    } else {
      x.level[at] = 2;
      x.citiesLeft[p] -= 1;
      x.settlementsLeft[p] += 1;
    }
    if (kind !== 'city') {
      updateLongestRoad(x);   // a new settlement can also cut someone's road
    }
    checkWinner(x);
  }

  function tradeRate(x, p, r) {
    let rate = 4;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (x.owner[v] !== p) {
        continue;
      }
      const port = x.board.portOfVertex[v];
      if (port === r) {
        return 2;
      }
      if (port === PORT_ANY) {
        rate = 3;
      }
    }
    return rate;
  }

  function bankTrade(x, p, give, get) {
    const rate = tradeRate(x, p, give);
    x.hand[p * 5 + give] -= rate;
    x.bank[give] += rate;
    x.hand[p * 5 + get] += 1;
    x.bank[get] -= 1;
  }

  function playerTrade(x, from, to, give, get) {
    x.hand[from * 5 + give] -= 1;
    x.hand[to * 5 + give] += 1;
    x.hand[to * 5 + get] -= 1;
    x.hand[from * 5 + get] += 1;
  }

  // Opening: place a settlement and a road. The second settlement pays one card per hex.
  function placeOpening(x, v, e) {
    const p = x.cur;
    x.owner[v] = p;
    x.level[v] = 1;
    x.settlementsLeft[p] -= 1;
    if (x.openingStep >= x.nP) {
      for (const h of GEO.vertHexes[v]) {
        const r = x.board.hexRes[h];
        if (r !== DESERT && x.bank[r] >= 1) {
          x.hand[p * 5 + r] += 1;
          x.bank[r] -= 1;
        }
      }
    }
    x.road[e] = p;
    x.roadsLeft[p] -= 1;
    x.openingStep += 1;
    if (x.openingStep >= 2 * x.nP) {
      x.phase = 'main';
      x.cur = x.first;
      updateLongestRoad(x);
    } else {
      // snake order: first, ..., last, last, ..., first
      const k = x.openingStep < x.nP ? x.openingStep : 2 * x.nP - 1 - x.openingStep;
      x.cur = (x.first + k) % x.nP;
    }
  }

  // Everyone with a building on a hex numbered `sum` collects (1 card, 2 for a city).
  // If the bank runs short of a resource, nobody gets it (unless only one player is owed).
  function produce(x, sum) {
    const owed = new Float64Array(x.nP * 5);
    for (let h = 0; h < GEO.numHexes; h++) {
      if (x.board.hexNum[h] !== sum || h === x.robber) {
        continue;
      }
      for (const v of GEO.hexVerts[h]) {
        if (x.owner[v] >= 0) {
          owed[x.owner[v] * 5 + x.board.hexRes[h]] += x.level[v];
        }
      }
    }
    payOut(x, owed, false);
  }

  // The same, with every hex paying its average per roll (expected-value dice roll).
  function produceExpected(x, onlyPlayer) {
    const owed = new Float64Array(x.nP * 5);
    for (let h = 0; h < GEO.numHexes; h++) {
      if (x.board.hexNum[h] === 0 || h === x.robber) {
        continue;
      }
      for (const v of GEO.hexVerts[h]) {
        const o = x.owner[v];
        if (o >= 0 && (onlyPlayer === undefined || o === onlyPlayer)) {
          owed[o * 5 + x.board.hexRes[h]] += P_ROLL[x.board.hexNum[h]] * x.level[v];
        }
      }
    }
    payOut(x, owed, true);
  }

  function payOut(x, owed, scaleIfShort) {
    for (let r = 0; r < 5; r++) {
      let total = 0;
      let owedPlayers = 0;
      for (let p = 0; p < x.nP; p++) {
        total += owed[p * 5 + r];
        owedPlayers += owed[p * 5 + r] > 0 ? 1 : 0;
      }
      if (total === 0) {
        continue;
      }
      let share = 1;
      if (total > x.bank[r]) {
        share = scaleIfShort || owedPlayers === 1 ? x.bank[r] / total : 0;
      }
      for (let p = 0; p < x.nP; p++) {
        x.hand[p * 5 + r] += owed[p * 5 + r] * share;
      }
      x.bank[r] -= total * share;
    }
  }

  function discardCount(x, p) {
    const total = Math.round(cards(x, p));
    return total > 7 ? Math.floor(total / 2) : 0;
  }

  // Discard rule (everyone uses it): throw away the cards you have the most spares of.
  // "Spare" = more than one settlement or city needs: wood 1, brick 1, sheep 1, wheat 2, ore 3.
  function chooseDiscard(x, p) {
    const keep = [1, 1, 1, 2, 3];
    const hand = Array.from(x.hand.slice(p * 5, p * 5 + 5));
    const out = [0, 0, 0, 0, 0];
    for (let i = 0; i < discardCount(x, p); i++) {
      let best = -1;
      for (let r = 0; r < 5; r++) {
        if (hand[r] >= 1 && (best < 0 || hand[r] - keep[r] > hand[best] - keep[best])) {
          best = r;
        }
      }
      hand[best] -= 1;
      out[best] += 1;
    }
    return out;
  }

  function discard(x, p, out) {
    for (let r = 0; r < 5; r++) {
      x.hand[p * 5 + r] -= out[r];
      x.bank[r] += out[r];
    }
  }

  function robberVictims(x, hex, roller) {
    const list = [];
    for (const v of GEO.hexVerts[hex]) {
      const o = x.owner[v];
      if (o >= 0 && o !== roller && list.indexOf(o) < 0 && cards(x, o) >= 1 - 1e-9) {
        list.push(o);
      }
    }
    return list.sort();
  }

  // Move the robber; `u` in [0,1) picks which card is stolen.
  function moveRobber(x, hex, victim, u) {
    x.robber = hex;
    if (victim < 0) {
      return -1;
    }
    let pick = Math.floor(u * Math.round(cards(x, victim)));
    for (let r = 0; r < 5; r++) {
      const count = Math.round(x.hand[victim * 5 + r]);
      if (pick < count) {
        x.hand[victim * 5 + r] -= 1;
        x.hand[x.cur * 5 + r] += 1;
        return r;
      }
      pick -= count;
    }
    return -1;
  }

  function endTurn(x) {
    x.cur = (x.cur + 1) % x.nP;
    x.turn += 1;
    checkWinner(x);
  }

  // ---------------------------------------------------------------- cost
  // V_j(x) = how good position x is for player j, as a sum of terms.
  // The terminal cost of player i is p_i(x) = (best rival's V) - V_i, so lower is better.
  // A few rounds of lookahead rarely reach 10 points, so V also prices what comes after
  // the horizon: production, room to expand, useful cards (the "tail" of the cost).

  const COSTS = {
    points: { label: 'Max point gap', terms: ['vp'], rival: true },
    position: { label: 'Points + position', terms: ['vp', 'production', 'room', 'hand', 'overSeven'], rival: true },
    longestRoad: { label: 'Points + position + Longest Road', terms: ['vp', 'production', 'room', 'hand', 'overSeven', 'longestRoad'], rival: true },
    justWin: { label: 'Just win (ignore rivals)', terms: ['vp', 'production', 'room', 'hand', 'overSeven'], rival: false }
  };

  const WEIGHTS = { vp: 1, production: 2, room: 1, hand: 0.3, overSeven: -0.2, longestRoad: 1 };
  const WIN_BONUS = 100;

  // Value of one card: 1, a little more if you can trade it at a port.
  function cardValues(x, p) {
    const values = [];
    for (let r = 0; r < 5; r++) {
      values.push(1 + (1 / tradeRate(x, p, r) - 1 / 4));
    }
    return values;
  }

  // Expected value of the cards a spot would produce per round.
  function spotIncome(x, v, values) {
    let income = 0;
    for (const h of GEO.vertHexes[v]) {
      if (x.board.hexNum[h] > 0 && h !== x.robber) {
        income += P_ROLL[x.board.hexNum[h]] * values[x.board.hexRes[h]];
      }
    }
    return income * x.nP;
  }

  // Corners reachable with at most 2 new roads: distance 0, 1 or 2 (else -1).
  function roadDistances(x, p) {
    const dist = new Int8Array(GEO.numVerts).fill(-1);
    const queue = [];
    for (let v = 0; v < GEO.numVerts; v++) {
      if (x.owner[v] === p || (x.owner[v] === -1 && touchesOwnRoad(x, p, v))) {
        dist[v] = 0;
        queue.push(v);
      }
    }
    for (let i = 0; i < queue.length; i++) {
      const v = queue[i];
      if (dist[v] >= 2 || (x.owner[v] !== -1 && x.owner[v] !== p)) {
        continue;
      }
      for (const e of GEO.vertEdges[v]) {
        const w = GEO.edgeVerts[e][0] === v ? GEO.edgeVerts[e][1] : GEO.edgeVerts[e][0];
        if ((x.road[e] === -1 || x.road[e] === p) && dist[w] === -1) {
          dist[w] = dist[v] + 1;
          queue.push(w);
        }
      }
    }
    return dist;
  }

  // The terms of V_p, each already multiplied by its weight.
  function valueTerms(x, p, cost) {
    const terms = {};
    for (const name of cost.terms) {
      terms[name] = 0;
    }
    terms.vp = victoryPoints(x, p) + (victoryPoints(x, p) >= WIN_VP ? WIN_BONUS : 0);
    if (cost.terms.length === 1) {
      return terms;
    }
    const values = cardValues(x, p);
    // production: expected cards per round from p's buildings
    let production = 0;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (x.owner[v] === p) {
        production += x.level[v] * spotIncome(x, v, values);
      }
    }
    terms.production = WEIGHTS.production * production;
    // room: free spots within two roads (0.3 each), plus the income of the best one,
    // halved for each road still needed to reach it
    const dist = roadDistances(x, p);
    let freeSpots = 0;
    let bestReach = 0;
    for (let v = 0; v < GEO.numVerts; v++) {
      if (dist[v] >= 0 && spotIsFree(x, v)) {
        freeSpots += 1;
        if (x.settlementsLeft[p] > 0) {
          bestReach = Math.max(bestReach, spotIncome(x, v, values) * Math.pow(0.5, dist[v]));
        }
      }
    }
    terms.room = WEIGHTS.room * (0.3 * freeSpots + bestReach);
    // hand: cards that a build can use (at most what one settlement or city needs)
    const useful = [1, 1, 1, 2, 3];
    let hand = 0;
    for (let r = 0; r < 5; r++) {
      hand += values[r] * Math.min(x.hand[p * 5 + r], useful[r]);
    }
    terms.hand = WEIGHTS.hand * hand;
    terms.overSeven = WEIGHTS.overSeven * Math.max(0, cards(x, p) - 7);
    if (cost.terms.indexOf('longestRoad') >= 0) {
      terms.longestRoad = WEIGHTS.longestRoad * longestRoadProgress(x, p);
    }
    return terms;
  }

  // Worth up to the card's 2 points: full when one road short of taking it, 0 when four or more short.
  function longestRoadProgress(x, p) {
    if (x.longestRoad === p) {
      return 0;   // already counted in the points
    }
    let toBeat = 4;
    for (let j = 0; j < x.nP; j++) {
      if (j !== p) {
        toBeat = Math.max(toBeat, x.roadLength[j]);
      }
    }
    const short = toBeat + 1 - x.roadLength[p];
    return 2 * Math.max(0, 1 - (short - 1) / 3);
  }

  function value(x, p, cost) {
    const terms = valueTerms(x, p, cost);
    let total = 0;
    for (const name in terms) {
      total += terms[name];
    }
    return total;
  }

  // Terminal cost p(x) for every player at once: J[i] = (best rival's value) - (i's value).
  function terminalCost(x, cost) {
    const values = [];
    for (let p = 0; p < x.nP; p++) {
      values.push(value(x, p, cost));
    }
    return values.map(function (mine, i) {
      if (!cost.rival) {
        return -mine;
      }
      let rival = -Infinity;
      for (let j = 0; j < x.nP; j++) {
        if (j !== i) {
          rival = Math.max(rival, values[j]);
        }
      }
      return rival - mine;
    });
  }

  // ---------------------------------------------------------------- input set U(x)
  // A turn plan is a list of actions: bank trades and builds. We can't try every
  // possible plan, so we grow plans one build at a time, keep the best few of each
  // kind, and return at most M plans ranked by their one-step cost.

  // Bank trades that make `need` affordable, giving away whatever we have most spare.
  function tradesToAfford(x, p, need) {
    const hand = Array.from(x.hand.slice(p * 5, p * 5 + 5));
    const bank = Array.from(x.bank);
    const trades = [];
    for (let guard = 0; guard < 8; guard++) {
      const missing = need.findIndex(function (n, r) { return hand[r] < n - 1e-9; });
      if (missing < 0) {
        return trades;
      }
      if (bank[missing] < 1) {
        return null;
      }
      let give = -1;
      for (let r = 0; r < 5; r++) {
        const spare = hand[r] - need[r] - tradeRate(x, p, r);
        if (r !== missing && spare >= -1e-9 && (give < 0 || spare > hand[give] - need[give] - tradeRate(x, p, give))) {
          give = r;
        }
      }
      if (give < 0) {
        return null;
      }
      hand[give] -= tradeRate(x, p, give);
      bank[give] += tradeRate(x, p, give);
      hand[missing] += 1;
      bank[missing] -= 1;
      trades.push({ type: 'bank', give: give, get: missing });
    }
    return null;
  }

  function applyActions(x, actions) {
    for (const a of actions) {
      if (x.phase === 'over') {
        break;
      }
      if (a.type === 'bank') {
        bankTrade(x, x.cur, a.give, a.get);
      } else if (a.type === 'player') {
        playerTrade(x, x.cur, a.with, a.give, a.get);
      } else {
        build(x, a.kind, a.at);
      }
    }
  }

  // A plan can start with one trade: with the bank (4:1, or better at a port), or one
  // card for one card with another player. Then up to 3 builds. A player trade is only
  // listed if the other player would gain by it too (its own one-step cost goes down).
  function tradeOptions(x, p, cost, playerTrades) {
    const options = [];
    const before = playerTrades ? terminalCost(x, cost) : null;
    for (let give = 0; give < 5; give++) {
      for (let get = 0; get < 5; get++) {
        if (get === give) {
          continue;
        }
        if (x.hand[p * 5 + give] >= tradeRate(x, p, give) && x.bank[get] >= 1) {
          options.push({ type: 'bank', give: give, get: get });
        }
        if (!playerTrades || x.hand[p * 5 + give] < 1) {
          continue;
        }
        for (let q = 0; q < x.nP; q++) {
          if (q === p || x.hand[q * 5 + get] < 1) {
            continue;
          }
          const after = copyState(x);
          playerTrade(after, p, q, give, get);
          if (terminalCost(after, cost)[q] < before[q] - 0.01) {
            options.push({ type: 'player', with: q, give: give, get: get });
          }
        }
      }
    }
    return options;
  }

  function turnPlans(x, p, cost, maxPlans, playerTrades) {
    const costOf = function (state) { return terminalCost(state, cost)[p]; };
    const seen = new Set([stateKey(x)]);
    const save = { actions: [], x: x, J: costOf(x) };
    // first step: nothing, or one trade (keep the best few trades)
    const trades = [];
    for (const trade of tradeOptions(x, p, cost, playerTrades)) {
      const after = copyState(x);
      applyActions(after, [trade]);
      const key = stateKey(after);
      if (!seen.has(key)) {
        seen.add(key);
        trades.push({ actions: [trade], x: after, J: costOf(after) });
      }
    }
    trades.sort(function (a, b) { return a.J - b.J; });
    const all = trades.slice(0, maxPlans);
    let frontier = [save].concat(all);
    // then up to 3 builds, each with the bank trades needed to pay for it
    for (let builds = 1; builds <= 3; builds++) {
      const next = [];
      for (const plan of frontier) {
        if (plan.x.phase === 'over') {
          continue;
        }
        for (const kind of ['city', 'settlement', 'road']) {
          const pay = tradesToAfford(plan.x, p, COST[kind]);
          if (pay === null) {
            continue;
          }
          const options = [];
          for (const at of legalSpots(plan.x, p, kind)) {
            const actions = pay.concat([{ type: 'build', kind: kind, at: at }]);
            const after = copyState(plan.x);
            applyActions(after, actions);
            options.push({ actions: plan.actions.concat(actions), x: after, J: costOf(after) });
          }
          options.sort(function (a, b) { return a.J - b.J; });
          for (const option of options.slice(0, 3)) {
            const key = stateKey(option.x);
            if (!seen.has(key)) {
              seen.add(key);
              next.push(option);
            }
          }
        }
      }
      next.sort(function (a, b) { return a.J - b.J; });
      frontier = next.slice(0, maxPlans);
      all.push.apply(all, frontier);
    }
    all.sort(function (a, b) { return a.J - b.J; });
    return [save].concat(all.slice(0, maxPlans - 1)).sort(function (a, b) { return a.J - b.J; });
  }

  // ---------------------------------------------------------------- the MPC: CFTOC solved each turn
  //
  //   minimize over our next turns   E[ p(x_N) ]
  //   subject to   x_{k+1} = g(x_k, u_k, w_k)   (the rules above, with dice w)
  //                u_k in U(x_k)                (turnPlans)
  //
  // We branch over our own plans for the first INPUT_HORIZON turns (N_u in class);
  // after that we just play our one-step best plan (the tail policy).
  // How we predict the opponents is a setting (model):
  //   'greedy'   each plays its own one-step best plan by our cost (max^n)
  //   'scripted' each plays by the scripted beginner rules
  //   'mpc'      each looks 1 round ahead itself (slow)
  // The dice: 'expected' gives every hex its average income each roll (cards as
  // decimals: the expected-value dice roll); 'sampled' averages K random dice sequences
  // (averaged dice rolls).

  const INPUT_HORIZON = 2;

  const DEFAULT_SETTINGS = { N: 1, cost: 'position', dice: 'expected', K: 8, M: 8, model: 'greedy', trading: true };

  function solve(x, settings, seed) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings);
    const cost = COSTS[s.cost];
    const me = x.cur;
    const rng = mulberry32(hashInts(seed || 0, x.turn, me, 77));
    const rollsNeeded = x.nP * (s.N + 1);
    const samples = diceSamples(rng, s, rollsNeeded);
    const ctx = newContext(me, s, samples);
    const plans = turnPlans(x, me, cost, s.M, s.trading);
    const candidates = plans.map(function (plan) {
      let J = 0;
      let terms = null;
      for (const rolls of samples) {
        ctx.rolls = rolls;
        const leaf = s.N === 0 ? leafOf(plan.x, ctx) : lookAhead(plan.x, ctx, 1, 0);
        J += leaf.J[me] / samples.length;
        terms = addTerms(terms, leaf.terms, 1 / samples.length);
      }
      return { plan: plan, J: J, terms: terms };
    });
    let best = 0;
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].J < candidates[best].J - 1e-12) {
        best = i;
      }
    }
    return { actions: candidates[best].plan.actions, J: candidates[best].J, candidates: candidates, best: best, positions: ctx.positions };
  }

  function diceSamples(rng, s, rollsNeeded) {
    const samples = [];
    const runs = s.dice === 'sampled' && s.N > 0 ? s.K : 1;
    for (let k = 0; k < runs; k++) {
      const rolls = [];
      for (let i = 0; i < rollsNeeded; i++) {
        rolls.push({ sum: rollDice(rng), u: rng() });
      }
      samples.push(rolls);
    }
    return samples;
  }

  function newContext(me, s, samples) {
    return { me: me, N: s.N, cost: COSTS[s.cost], costName: s.cost, dice: s.dice, M: s.M, model: s.model,
      trading: s.trading, rolls: samples[0], positions: 0 };
  }

  // Player p's expected cost from position x, looking s.N rounds ahead, when it is
  // someone else's move (used to decide whether to accept a trade).
  function costToGo(x, p, settings, seed) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings);
    const samples = diceSamples(mulberry32(hashInts(seed || 0, x.turn, p, 78)), s, x.nP * (s.N + 1));
    const ctx = newContext(p, s, samples);
    let J = 0;
    for (const rolls of samples) {
      ctx.rolls = rolls;
      J += (s.N === 0 ? leafOf(x, ctx) : lookAhead(x, ctx, 1, 0)).J[p] / samples.length;
    }
    return J;
  }

  // How we predict an opponent's turn (see the comment above solve).
  function opponentTurn(x, ctx) {
    const after = copyState(x);
    if (ctx.model === 'scripted') {
      applyActions(after, scriptedPlayer().turn(x).actions);
      return after;
    }
    if (ctx.model === 'mpc') {
      applyActions(after, solve(x, { N: 1, cost: ctx.costName, dice: 'expected', model: 'greedy', trading: ctx.trading }, 0).actions);
      return after;
    }
    return turnPlans(x, x.cur, ctx.cost, 6, ctx.trading)[0].x;
  }

  function addTerms(sum, terms, weight) {
    const out = sum || {};
    for (const name in terms) {
      out[name] = (out[name] || 0) + weight * terms[name];
    }
    return out;
  }

  // The leaf: terminal cost of everyone, plus our own cost split into terms (for explanations).
  function leafOf(x, ctx) {
    ctx.positions += 1;
    const J = terminalCost(x, ctx.cost);
    const mine = valueTerms(x, ctx.me, ctx.cost);
    const terms = {};
    for (const name in mine) {
      terms[name] = -mine[name];
    }
    terms.rival = J[ctx.me] + value(x, ctx.me, ctx.cost);   // the "best rival" part of J
    return { J: J, terms: terms };
  }

  // After someone's turn: next player rolls, then plays. `depth` counts our own turns.
  function lookAhead(x, ctx, depth, rollIndex) {
    if (x.phase === 'over' || depth > ctx.N) {
      return leafOf(x, ctx);
    }
    const next = copyState(x);
    endTurn(next);
    if (next.phase === 'over') {
      return leafOf(next, ctx);
    }
    const roll = ctx.rolls[rollIndex % ctx.rolls.length];
    if (ctx.dice === 'expected') {
      produceExpected(next);
      expectedDiscard(next);
    } else if (roll.sum === 7) {
      for (let q = 0; q < next.nP; q++) {
        discard(next, q, chooseDiscard(next, q));
      }
      const choice = robberByCost(next, next.cur, ctx.cost);
      moveRobber(next, choice.hex, choice.victim, roll.u);
    } else {
      produce(next, roll.sum);
    }
    ctx.positions += 1;
    if (next.cur !== ctx.me) {
      return lookAhead(opponentTurn(next, ctx), ctx, depth, rollIndex + 1);
    }
    const plans = turnPlans(next, next.cur, ctx.cost, ctx.M, ctx.trading);
    if (depth >= ctx.N) {
      return leafOf(plans[0].x, ctx);
    }
    if (depth >= INPUT_HORIZON) {
      return lookAhead(plans[0].x, ctx, depth + 1, rollIndex + 1);   // tail policy
    }
    let best = null;
    for (const plan of plans) {
      const leaf = lookAhead(plan.x, ctx, depth + 1, rollIndex + 1);
      if (best === null || leaf.J[ctx.me] < best.J[ctx.me] - 1e-12) {
        best = leaf;
      }
    }
    return best;
  }

  // With decimal cards, a 7 (1 roll in 6) costs anyone over 7 cards a sixth of the half they'd discard.
  function expectedDiscard(x) {
    for (let p = 0; p < x.nP; p++) {
      const total = cards(x, p);
      if (total > 7) {
        const keep = 1 - (1 / 6) * Math.floor(total / 2) / total;
        for (let r = 0; r < 5; r++) {
          x.bank[r] += x.hand[p * 5 + r] * (1 - keep);
          x.hand[p * 5 + r] *= keep;
        }
      }
    }
  }

  // Robber for a cost-minimizing player: the hex that lowers its cost the most;
  // steal from the strongest player there.
  function robberByCost(x, roller, cost) {
    let bestHex = -1;
    let bestJ = Infinity;
    for (let h = 0; h < GEO.numHexes; h++) {
      if (h === x.robber) {
        continue;
      }
      const trial = copyState(x);
      trial.robber = h;
      const J = terminalCost(trial, cost)[roller];
      if (J < bestJ - 1e-9) {
        bestJ = J;
        bestHex = h;
      }
    }
    let victim = -1;
    for (const q of robberVictims(x, bestHex, roller)) {
      if (victim < 0 || value(x, q, cost) > value(x, victim, cost)) {
        victim = q;
      }
    }
    return { hex: bestHex, victim: victim };
  }

  // One line of explanation: what the chosen plan wins on against the runner-up.
  const TERM_NAMES = { vp: 'points', production: 'production', room: 'room to expand', hand: 'useful cards',
    overSeven: 'robber risk', longestRoad: 'Longest Road', rival: 'the leading rival' };

  function explain(x, result) {
    const sorted = result.candidates.slice().sort(function (a, b) { return a.J - b.J; });
    const chosen = sorted[0];
    const label = planText(x.board, chosen.plan.actions);
    if (sorted.length < 2) {
      return label + ': the only plan available.';
    }
    const other = sorted[1];
    let deciding = null;
    for (const name in chosen.terms) {
      const gain = other.terms[name] - chosen.terms[name];
      if (deciding === null || gain > deciding.gain) {
        deciding = { name: name, gain: gain };
      }
    }
    return label + '. It beats "' + planText(x.board, other.plan.actions) + '" by ' + (other.J - chosen.J).toFixed(2) +
      ' in expected cost, mostly through ' + TERM_NAMES[deciding.name] + '.';
  }

  function planText(board, actions) {
    if (actions.length === 0) {
      return 'Save cards';
    }
    const parts = [];
    for (const a of actions) {
      if (a.type === 'player') {
        parts.push('trade 1 ' + RESOURCES[a.give] + ' for 1 ' + RESOURCES[a.get] + ' with player ' + (a.with + 1));
      }
    }
    const trades = actions.filter(function (a) { return a.type === 'bank'; }).length;
    if (trades > 0) {
      parts.push(trades === 1 ? 'trade with the bank' : 'make ' + trades + ' bank trades');
    }
    for (const a of actions) {
      if (a.type === 'build') {
        parts.push(a.kind === 'road' ? roadName(board, a.at) : a.kind + ' on ' + spotName(board, a.at));
      }
    }
    const text = parts.join(', then ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // ---------------------------------------------------------------- the opening (its own small MPC)
  // Cost of a spot: pips (more red numbers = more income), a mix of resources, ports.
  // Lookahead: assume each player after us takes its best spot, then see which spot we
  // get on our next pick. Choose the first pick with the best total.

  function spotScore(x, p, v) {
    let score = vertexPips(x.board, v);
    const have = new Set();
    for (let w = 0; w < GEO.numVerts; w++) {
      if (x.owner[w] === p) {
        for (const h of GEO.vertHexes[w]) {
          have.add(x.board.hexRes[h]);
        }
      }
    }
    for (const h of GEO.vertHexes[v]) {
      const r = x.board.hexRes[h];
      if (r !== DESERT && !have.has(r)) {
        score += 1.5;   // a resource we don't have yet
        have.add(r);
      }
    }
    const port = x.board.portOfVertex[v];
    if (port === PORT_ANY) {
      score += 1;
    } else if (port >= 0 && have.has(port)) {
      score += 1.5;
    }
    return score;
  }

  function bestSpots(x, p, count) {
    return openingSpots(x).map(function (v) { return { v: v, score: spotScore(x, p, v) }; })
      .sort(function (a, b) { return b.score - a.score || a.v - b.v; }).slice(0, count);
  }

  function openingRoad(x, v) {
    // point the road at the best free spot two steps away
    let best = null;
    for (const e of GEO.vertEdges[v]) {
      if (x.road[e] !== -1) {
        continue;
      }
      const w = GEO.edgeVerts[e][0] === v ? GEO.edgeVerts[e][1] : GEO.edgeVerts[e][0];
      let score = 0;
      for (const z of GEO.vertVerts[w]) {
        if (z !== v && spotIsFree(x, z)) {
          score = Math.max(score, vertexPips(x.board, z));
        }
      }
      if (best === null || score > best.score) {
        best = { e: e, score: score };
      }
    }
    return best.e;
  }

  function chooseOpening(x) {
    const me = x.cur;
    let best = null;
    for (const option of bestSpots(x, me, 8)) {
      const trial = copyState(x);
      placeOpening(trial, option.v, openingRoad(trial, option.v));
      // others pick greedily until it's our turn again (or the opening ends)
      while (trial.phase === 'opening' && trial.cur !== me) {
        const pick = bestSpots(trial, trial.cur, 1)[0].v;
        placeOpening(trial, pick, openingRoad(trial, pick));
      }
      const later = trial.phase === 'opening' ? bestSpots(trial, me, 1)[0].score : 0;
      const total = option.score + later;
      if (best === null || total > best.total) {
        best = { v: option.v, total: total };
      }
    }
    return { v: best.v, e: openingRoad(x, best.v) };
  }

  // ---------------------------------------------------------------- players
  // Each player answers: opening pick, turn plan, robber, trade offers.

  // Scripted: fixed beginner rules, no lookahead.
  //   opening: the free spot with the most pips
  //   turn:    city if affordable, else settlement, else road toward the best open spot
  //   robber:  block the hex that costs opponents the most, steal from the points leader
  function scriptedPlayer() {
    return {
      name: 'Scripted',
      opening: function (x) {
        const v = openingSpots(x).sort(function (a, b) { return vertexPips(x.board, b) - vertexPips(x.board, a) || a - b; })[0];
        return { v: v, e: openingRoad(x, v) };
      },
      turn: function (x) {
        const p = x.cur;
        const state = copyState(x);
        const actions = [];
        for (let step = 0; step < 6 && state.phase !== 'over'; step++) {
          const next = scriptedBuild(state, p);
          if (next === null) {
            break;
          }
          applyActions(state, next);
          actions.push.apply(actions, next);
        }
        return { actions: actions };
      },
      robber: function (x) {
        let best = null;
        for (let h = 0; h < GEO.numHexes; h++) {
          if (h === x.robber || x.board.hexNum[h] === 0) {
            continue;
          }
          let score = 0;
          for (const v of GEO.hexVerts[h]) {
            if (x.owner[v] === x.cur) {
              score -= 100;
            } else if (x.owner[v] >= 0) {
              score += PIPS[x.board.hexNum[h]] * x.level[v] * (1 + 0.1 * victoryPoints(x, x.owner[v]));
            }
          }
          if (best === null || score > best.score) {
            best = { hex: h, score: score };
          }
        }
        const victims = robberVictims(x, best.hex, x.cur);
        victims.sort(function (a, b) { return victoryPoints(x, b) - victoryPoints(x, a); });
        return { hex: best.hex, victim: victims.length > 0 ? victims[0] : -1 };
      },
      acceptsTrade: function (x, p, gets, gives) {
        // takes a card it needs for its next build, for a card it has spare
        const need = canAfford(x, p, COST.settlement) ? COST.city : COST.settlement;
        return x.hand[p * 5 + gets] < need[gets] && x.hand[p * 5 + gives] - 1 >= need[gives];
      }
    };
  }

  function scriptedBuild(x, p) {
    const byPips = function (a, b) { return vertexPips(x.board, b) - vertexPips(x.board, a); };
    for (const kind of ['city', 'settlement']) {
      const spots = legalSpots(x, p, kind).sort(byPips);
      const trades = tradesToAfford(x, p, COST[kind]);
      if (spots.length > 0 && trades !== null) {
        return trades.concat([{ type: 'build', kind: kind, at: spots[0] }]);
      }
    }
    const trades = tradesToAfford(x, p, COST.road);
    if (legalSpots(x, p, 'settlement').length > 0 || x.settlementsLeft[p] === 0 || trades === null) {
      return null;   // only builds roads when it has nowhere to settle
    }
    let best = null;
    for (const e of legalSpots(x, p, 'road')) {
      let score = 0;
      for (const v of GEO.edgeVerts[e]) {
        for (const w of [v].concat(GEO.vertVerts[v])) {
          if (spotIsFree(x, w)) {
            score = Math.max(score, vertexPips(x.board, w));
          }
        }
      }
      if (best === null || score > best.score) {
        best = { e: e, score: score };
      }
    }
    return best === null ? null : trades.concat([{ type: 'build', kind: 'road', at: best.e }]);
  }

  // MPC player. lookahead 0 is the greedy player (best plan for this turn only).
  function mpcPlayer(settings) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings);
    const cost = COSTS[s.cost];
    return {
      name: s.N === 0 ? 'Greedy' : 'MPC, ' + s.N + (s.N === 1 ? ' round' : ' rounds') + ' ahead',
      settings: s,
      opening: chooseOpening,
      turn: function (x, game, noPlayerTrades) {
        const run = Object.assign({}, s, { trading: game.trading && !noPlayerTrades });
        const result = solve(x, run, game.seed);
        return { actions: result.actions, result: result };
      },
      robber: function (x) {
        return robberByCost(x, x.cur, cost);
      },
      acceptsTrade: function (x, p, gets, gives, game) {
        // accept if our expected cost, looking ahead as far as we always do, goes down
        const after = copyState(x);
        after.hand[p * 5 + gets] += 1;
        after.hand[p * 5 + gives] -= 1;
        return costToGo(after, p, s, game.seed) < costToGo(x, p, s, game.seed) - 0.01;
      }
    };
  }

  // ---------------------------------------------------------------- the game
  // A game holds the state x, the players, the seeded dice and a log.
  // watch.html calls step() repeatedly; play.html drives the human's turns itself
  // with the same pieces (roll, discard, moveRobber, applyActions, endTurn).

  function newGame(options) {
    const board = makeBoard(options.seed);
    const nP = options.players.length;
    const x = newState(board, nP, options.firstPlayer || 0);
    return {
      seed: options.seed,
      x: x,
      players: options.players,
      trading: options.trading !== false,
      dice: mulberry32(hashInts(options.seed, 1)),
      steal: mulberry32(hashInts(options.seed, 2)),
      log: []
    };
  }

  function log(game, player, kind, text, extra) {
    const vp = [];
    for (let p = 0; p < game.x.nP; p++) {
      vp.push(victoryPoints(game.x, p));
    }
    game.log.push(Object.assign({ turn: game.x.turn, player: player, kind: kind, text: text, vp: vp }, extra || {}));
  }

  // One step: an opening pick, or a whole turn. Only for computer players.
  function step(game) {
    const x = game.x;
    if (x.phase === 'over') {
      return;
    }
    const p = x.cur;
    const player = game.players[p];
    if (x.phase === 'opening') {
      const pick = player.opening(x);
      log(game, p, 'opening', 'Settlement on ' + spotName(x.board, pick.v), { actions: [{ type: 'build', kind: 'settlement', at: pick.v }, { type: 'build', kind: 'road', at: pick.e }] });
      placeOpening(x, pick.v, pick.e);
      return;
    }
    if (x.turn >= MAX_TURNS) {
      x.phase = 'over';
      return;
    }
    roll(game);
    if (x.lastRoll === 7) {
      for (let q = 0; q < x.nP; q++) {
        if (discardCount(x, q) > 0) {
          discardCards(game, q, chooseDiscard(x, q));
        }
      }
      const choice = player.robber(x);
      robber(game, choice.hex, choice.victim);
    }
    let plan = player.turn(x, game);
    const offer = plan.actions.find(function (a) { return a.type === 'player'; });
    if (offer) {
      const partner = game.players[offer.with];
      const yes = partner.acceptsTrade && partner.acceptsTrade(x, offer.with, offer.give, offer.get, game);
      if (!yes) {
        log(game, p, 'offer', 'offered 1 ' + RESOURCES[offer.give] + ' for 1 ' + RESOURCES[offer.get] + ' to player ' + (offer.with + 1) + ', declined');
        plan = player.turn(x, game, true);
      }
    }
    applyActions(x, plan.actions);
    const extra = { actions: plan.actions };
    if (plan.result) {
      extra.J = plan.result.J;
      extra.positions = plan.result.positions;
      extra.why = explain(x, plan.result);
      extra.options = plan.result.candidates.map(function (c) { return { text: planText(x.board, c.plan.actions), J: c.J }; });
    }
    log(game, p, 'plan', planText(x.board, plan.actions), extra);
    if (x.phase !== 'over') {
      endTurn(x);
    }
  }

  function roll(game) {
    const x = game.x;
    const sum = rollDice(game.dice);
    x.lastRoll = sum;
    if (sum !== 7) {
      produce(x, sum);
    }
    log(game, x.cur, 'roll', 'rolled ' + sum);
    return sum;
  }

  function discardCards(game, p, out) {
    discard(game.x, p, out);
    log(game, p, 'discard', 'discarded ' + out.map(function (n, r) { return n > 0 ? n + ' ' + RESOURCES[r] : ''; }).filter(Boolean).join(', '));
  }

  function robber(game, hex, victim) {
    const x = game.x;
    const stolen = moveRobber(x, hex, victim, game.steal());
    const where = x.board.hexRes[hex] === DESERT ? 'the desert' : RESOURCES[x.board.hexRes[hex]] + ' ' + x.board.hexNum[hex];
    log(game, x.cur, 'robber', 'moved the robber to ' + where + (victim >= 0 ? ' and stole a card from player ' + (victim + 1) : ''));
    return stolen;
  }

  // The log as CSV text, for saving.
  function logCsv(game, names, settingsText) {
    const quote = function (text) { return '"' + String(text).replace(/"/g, '""') + '"'; };
    const lines = ['turn,player,kind,text,points,expected_cost,positions_searched,why'];
    lines.push(['', '', 'settings', quote(settingsText + '; seed ' + game.seed), '', '', '', ''].join(','));
    for (const entry of game.log) {
      lines.push([entry.turn, names[entry.player], entry.kind, quote(entry.text), quote(entry.vp.join(' / ')),
        entry.J === undefined ? '' : entry.J.toFixed(3), entry.positions || '', entry.why ? quote(entry.why) : ''].join(','));
    }
    const x = game.x;
    const result = x.winner >= 0 ? names[x.winner] + ' won' : 'not finished';
    lines.push([x.turn, '', 'result', quote(result), quote(Array.from({ length: x.nP }, function (_, p) { return victoryPoints(x, p); }).join(' / ')), '', '', ''].join(','));
    return lines.join('\n');
  }

  const Catan = {
    // board and state
    GEO: GEO, RESOURCES: RESOURCES, COST: COST, PIPS: PIPS, PORT_ANY: PORT_ANY, DESERT: DESERT, WIN_VP: WIN_VP,
    makeBoard: makeBoard, newState: newState, copyState: copyState, victoryPoints: victoryPoints, cards: cards,
    vertexPips: vertexPips, spotName: spotName, roadName: roadName, tradeRate: tradeRate,
    // rules
    legalSpots: legalSpots, openingSpots: openingSpots, canAfford: canAfford, build: build, bankTrade: bankTrade,
    playerTrade: playerTrade, placeOpening: placeOpening, openingRoad: openingRoad, discardCount: discardCount,
    chooseDiscard: chooseDiscard, robberVictims: robberVictims, endTurn: endTurn, applyActions: applyActions,
    // cost and MPC
    COSTS: COSTS, WEIGHTS: WEIGHTS, valueTerms: valueTerms, terminalCost: terminalCost, turnPlans: turnPlans,
    solve: solve, explain: explain, planText: planText, chooseOpening: chooseOpening, spotScore: spotScore,
    // players and games
    scriptedPlayer: scriptedPlayer, mpcPlayer: mpcPlayer, newGame: newGame, step: step, roll: roll,
    discardCards: discardCards, robber: robber, costToGo: costToGo, log: log, logCsv: logCsv,
    hashInts: hashInts
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Catan;
  } else {
    root.Catan = Catan;
  }
})(typeof self !== 'undefined' ? self : this);
