// ===================================================================
// rules: state, legality, transitions, invariants
// ===================================================================

const PHASE_SETUP = 0;
const PHASE_MAIN = 1;
const PHASE_OVER = 2;
const MAX_TURNS_DEFAULT = 400;
const DISCARD_LIMIT = 7;

function newState(board, numPlayers, vpTarget) {
  const s = {
    board: board,
    nP: numPlayers,
    vpTarget: vpTarget,
    phase: PHASE_SETUP,
    setupStep: 0,
    setupNeedsRoad: false,
    lastSetupVertex: -1,
    cur: 0,
    turn: 0,
    rolled: false,
    robber: board.desertHex,
    vOwner: new Int8Array(GEO.numVerts).fill(-1),
    vLevel: new Int8Array(GEO.numVerts),
    eOwner: new Int8Array(GEO.numEdges).fill(-1),
    hand: new Float64Array(numPlayers * NUM_RES),
    bank: new Float64Array(NUM_RES).fill(BANK_START),
    roadsLeft: new Int8Array(numPlayers).fill(PIECE_LIMITS.road),
    settLeft: new Int8Array(numPlayers).fill(PIECE_LIMITS.settlement),
    cityLeft: new Int8Array(numPlayers).fill(PIECE_LIMITS.city),
    roadLen: new Int8Array(numPlayers),
    lrHolder: -1,
    winner: -1,
    lastRoll: 0,
    tradesThisTurn: 0
  };
  return s;
}

function cloneState(s) {
  return {
    board: s.board,
    nP: s.nP,
    vpTarget: s.vpTarget,
    phase: s.phase,
    setupStep: s.setupStep,
    setupNeedsRoad: s.setupNeedsRoad,
    lastSetupVertex: s.lastSetupVertex,
    cur: s.cur,
    turn: s.turn,
    rolled: s.rolled,
    robber: s.robber,
    vOwner: s.vOwner.slice(),
    vLevel: s.vLevel.slice(),
    eOwner: s.eOwner.slice(),
    hand: s.hand.slice(),
    bank: s.bank.slice(),
    roadsLeft: s.roadsLeft.slice(),
    settLeft: s.settLeft.slice(),
    cityLeft: s.cityLeft.slice(),
    roadLen: s.roadLen.slice(),
    lrHolder: s.lrHolder,
    winner: s.winner,
    lastRoll: s.lastRoll,
    tradesThisTurn: s.tradesThisTurn
  };
}

// A compact string that identifies the game position (used for dedupe and caching).
function stateKey(s) {
  let key = s.cur + '|' + s.robber + '|' + s.phase + '|' + s.lrHolder + '|';
  for (let i = 0; i < s.hand.length; i++) {
    key += Math.round(s.hand[i] * 1000) + ',';
  }
  key += '|';
  for (let v = 0; v < GEO.numVerts; v++) {
    if (s.vOwner[v] >= 0) {
      key += v + ':' + s.vOwner[v] + ':' + s.vLevel[v] + ',';
    }
  }
  key += '|';
  for (let e = 0; e < GEO.numEdges; e++) {
    if (s.eOwner[e] >= 0) {
      key += e + ':' + s.eOwner[e] + ',';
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

function setupOrder(numPlayers) {
  const order = [];
  for (let p = 0; p < numPlayers; p++) {
    order.push(p);
  }
  for (let p = numPlayers - 1; p >= 0; p--) {
    order.push(p);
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

// ---------- placement legality ----------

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

// ---------- longest road ----------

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

// ---------- transitions (mutate the state) ----------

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
  const order = setupOrder(s.nP);
  if (s.setupStep >= order.length) {
    s.phase = PHASE_MAIN;
    s.cur = 0;
    s.rolled = false;
    s.turn = 0;
    recomputeRoads(s, allPlayers(s));
  } else {
    s.cur = order[s.setupStep];
  }
}

function doBuild(s, kind, at) {
  const p = s.cur;
  if (kind === 'road') {
    payToBank(s, p, COST.road);
    s.eOwner[at] = p;
    s.roadsLeft[p] -= 1;
    recomputeRoads(s, [p]);
  } else if (kind === 'settlement') {
    payToBank(s, p, COST.settlement);
    s.vOwner[at] = p;
    s.vLevel[at] = 1;
    s.settLeft[p] -= 1;
    // a new settlement can cut another player's road
    const affected = [];
    for (let q = 0; q < s.nP; q++) {
      if (q !== p && s.roadLen[q] >= 2) {
        affected.push(q);
      }
    }
    if (affected.length > 0) {
      recomputeRoads(s, affected);
    }
  } else if (kind === 'city') {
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

// Production for a real dice sum (not 7), with the bank shortage rule:
// if the bank cannot pay everyone a resource, nobody gets it, unless only one player is owed.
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

// Expected production of one roll (certainty-equivalent model). Fractional cards.
// If the bank cannot cover the expectation, everyone is scaled down proportionally.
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
  victims.sort(function (a, b) { return a - b; });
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

// ---------- action interface (used by the GUI, random player and validators) ----------

function legalActions(s) {
  const actions = [];
  if (s.phase === PHASE_SETUP) {
    if (s.setupNeedsRoad) {
      for (const e of legalSetupRoads(s)) {
        actions.push({ type: 'setupRoad', e: e });
      }
    } else {
      for (const v of legalSetupSettlements(s)) {
        actions.push({ type: 'setupSettlement', v: v });
      }
    }
    return actions;
  }
  if (s.phase !== PHASE_MAIN) {
    return actions;
  }
  if (!s.rolled) {
    actions.push({ type: 'roll' });
    return actions;
  }
  const p = s.cur;
  if (hasResources(s, p, COST.city)) {
    for (const v of legalCitySpots(s, p)) {
      actions.push({ type: 'build', kind: 'city', at: v });
    }
  }
  if (hasResources(s, p, COST.settlement)) {
    for (const v of legalSettlementSpots(s, p)) {
      actions.push({ type: 'build', kind: 'settlement', at: v });
    }
  }
  if (hasResources(s, p, COST.road)) {
    for (const e of legalRoadSpots(s, p)) {
      actions.push({ type: 'build', kind: 'road', at: e });
    }
  }
  const rates = bankRates(s, p);
  for (let give = 0; give < NUM_RES; give++) {
    for (let get = 0; get < NUM_RES; get++) {
      if (canBankTrade(s, p, give, get, rates[give])) {
        actions.push({ type: 'bank', give: give, get: get });
      }
    }
  }
  actions.push({ type: 'end' });
  return actions;
}

// Returns a short reason if the action is illegal, or '' if it is legal.
function illegalReason(s, a) {
  const p = s.cur;
  if (s.phase === PHASE_OVER) {
    return 'The game is over.';
  }
  if (a.type === 'setupSettlement') {
    if (s.phase !== PHASE_SETUP || s.setupNeedsRoad) {
      return 'Place a road next to your settlement first.';
    }
    if (s.vOwner[a.v] !== -1) {
      return 'That spot is taken.';
    }
    if (!isSpotFree(s, a.v)) {
      return 'Too close to another settlement (distance rule).';
    }
    return '';
  }
  if (a.type === 'setupRoad') {
    if (s.phase !== PHASE_SETUP || !s.setupNeedsRoad) {
      return 'Place a settlement first.';
    }
    if (legalSetupRoads(s).indexOf(a.e) < 0) {
      return 'The road must touch the settlement you just placed.';
    }
    return '';
  }
  if (s.phase !== PHASE_MAIN) {
    return 'Finish the setup first.';
  }
  if (a.type === 'roll') {
    return s.rolled ? 'You already rolled.' : '';
  }
  if (!s.rolled) {
    return 'Roll the dice first.';
  }
  if (a.type === 'end') {
    return '';
  }
  if (a.type === 'build') {
    const cost = COST[a.kind];
    if (a.kind === 'road') {
      if (s.roadsLeft[p] <= 0) {
        return 'No roads left (limit 15).';
      }
      if (s.eOwner[a.at] !== -1) {
        return 'That edge already has a road.';
      }
      if (!canBuildRoadAt(s, p, a.at)) {
        return 'A road must connect to your road or building.';
      }
    } else if (a.kind === 'settlement') {
      if (s.settLeft[p] <= 0) {
        return 'No settlements left (limit 5).';
      }
      if (s.vOwner[a.at] !== -1) {
        return 'That spot is taken.';
      }
      if (!isSpotFree(s, a.at)) {
        return 'Too close to another settlement (distance rule).';
      }
      if (!touchesOwnRoad(s, p, a.at)) {
        return 'A settlement must touch one of your roads.';
      }
    } else if (a.kind === 'city') {
      if (s.cityLeft[p] <= 0) {
        return 'No cities left (limit 4).';
      }
      if (!canBuildCityAt(s, p, a.at)) {
        return 'A city must replace one of your settlements.';
      }
    }
    if (!hasResources(s, p, cost)) {
      return 'Not enough resources.';
    }
    return '';
  }
  if (a.type === 'bank') {
    const rate = bankRate(s, p, a.give);
    if (a.give === a.get) {
      return 'Pick two different resources.';
    }
    if (s.hand[p * NUM_RES + a.give] < rate - 1e-9) {
      return 'You need ' + rate + ' ' + RESOURCES[a.give] + ' for this trade.';
    }
    if (s.bank[a.get] < 1) {
      return 'The bank has no ' + RESOURCES[a.get] + ' left.';
    }
    return '';
  }
  if (a.type === 'trade') {
    if (s.tradesThisTurn >= 3) {
      return 'At most 3 player trades per turn.';
    }
    if (a.from !== p) {
      return 'Only the active player can propose trades.';
    }
    if (!isLegalPlayerTrade(s, a.from, a.to, a.give, a.get)) {
      return 'Illegal trade: 1-2 cards each way, different resources, both sides must hold them.';
    }
    return '';
  }
  return 'Unknown action.';
}

// Mutating version used internally. Assumes the action is legal unless check is true.
function doAction(s, a, check) {
  if (check) {
    const reason = illegalReason(s, a);
    if (reason !== '') {
      throw new Error('Illegal action ' + JSON.stringify(a) + ': ' + reason);
    }
  }
  const p = s.cur;
  if (a.type === 'setupSettlement') {
    doSetupSettlement(s, a.v);
  } else if (a.type === 'setupRoad') {
    doSetupRoad(s, a.e);
  } else if (a.type === 'build') {
    doBuild(s, a.kind, a.at);
  } else if (a.type === 'bank') {
    doBankTrade(s, p, a.give, a.get, bankRate(s, p, a.give));
  } else if (a.type === 'trade') {
    doPlayerTrade(s, a.from, a.to, a.give, a.get);
  } else if (a.type === 'end') {
    doEndTurn(s);
  } else if (a.type === 'rollResult') {
    s.rolled = true;
    s.lastRoll = a.sum;
    if (a.sum !== 7) {
      produce(s, a.sum);
    }
  } else if (a.type === 'discard') {
    doDiscard(s, a.player, a.cards);
  } else if (a.type === 'robber') {
    doRobber(s, a.hex, a.victim, a.stolen);
  } else {
    throw new Error('cannot apply action type ' + a.type);
  }
  return s;
}

// Pure interface from the build plan: returns a new state.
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

// ---------- invariants ----------

function checkInvariants(s) {
  for (let r = 0; r < NUM_RES; r++) {
    let total = s.bank[r];
    if (s.bank[r] < -1e-9) {
      throw new Error('invariant: bank negative for ' + RESOURCES[r]);
    }
    for (let p = 0; p < s.nP; p++) {
      const amount = s.hand[p * NUM_RES + r];
      if (amount < -1e-9) {
        throw new Error('invariant: negative hand for player ' + p + ' ' + RESOURCES[r]);
      }
      total += amount;
    }
    if (Math.abs(total - BANK_START) > 1e-6) {
      throw new Error('invariant: ' + RESOURCES[r] + ' not conserved, total ' + total);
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
          throw new Error('invariant: owned vertex with level 0');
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
      throw new Error('invariant: settlement count mismatch for player ' + p);
    }
    if (cities !== PIECE_LIMITS.city - s.cityLeft[p]) {
      throw new Error('invariant: city count mismatch for player ' + p);
    }
    if (roads !== PIECE_LIMITS.road - s.roadsLeft[p]) {
      throw new Error('invariant: road count mismatch for player ' + p);
    }
    if (s.settLeft[p] < 0 || s.cityLeft[p] < 0 || s.roadsLeft[p] < 0) {
      throw new Error('invariant: piece limit exceeded for player ' + p);
    }
    const fresh = longestRoadFor(s, p);
    if (fresh !== s.roadLen[p]) {
      throw new Error('invariant: longest road stale for player ' + p + ' (' + s.roadLen[p] + ' vs ' + fresh + ')');
    }
    const vpFromBoard = settlements + 2 * cities + (s.lrHolder === p ? 2 : 0);
    if (vpFromBoard !== victoryPoints(s, p)) {
      throw new Error('invariant: VP mismatch for player ' + p);
    }
  }
  for (let v = 0; v < GEO.numVerts; v++) {
    if (s.vOwner[v] < 0) {
      continue;
    }
    for (const w of GEO.vertVerts[v]) {
      if (s.vOwner[w] >= 0) {
        throw new Error('invariant: distance rule broken at vertex ' + v);
      }
    }
  }
  if (s.lrHolder >= 0 && s.roadLen[s.lrHolder] < 5) {
    throw new Error('invariant: longest road holder below 5');
  }
  return true;
}
