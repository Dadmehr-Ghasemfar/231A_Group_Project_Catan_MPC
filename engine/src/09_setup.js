// ===================================================================
// setup placement optimizer: vertex score v(s) and a max^n draft search
// ===================================================================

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

// v(s) = sum P(number) * w(resource) (in pips) + diversity + pair bonus + port value.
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
  const after = had.map(function (x, r) { return x || gives[r]; });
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
    port = 1.0;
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
  const e = setupRoadToward(st, v, function (x) { return vertexScore(st, p, x).total; });
  doSetupRoad(st, e);
  return { state: st, v: v, e: e };
}

function topSetupCandidates(s, count) {
  const p = s.cur;
  const list = legalSetupSettlements(s).map(function (v) {
    return { v: v, score: vertexScore(s, p, v).total };
  });
  list.sort(function (a, b) { return b.score - a.score || a.v - b.v; });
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

// max^n over the snake draft: each picker maximizes its own W at the end of setup.
// Below the search depth the remaining picks are filled greedily by v(s).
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
