// ===================================================================
// policies: random (tests only) and baseline (scripted)
// Interface: chooseSetup, chooseTurn, respondToTrade, chooseDiscard, chooseRobber
// ===================================================================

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
    name: 'Random',
    kind: 'random',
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
        const legal = legalActions(st).filter(function (a) { return a.type !== 'end'; });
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
      return { accept: accept, dV: accept ? 1 : -1, reason: 'random' };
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
    }
  };
}

// Progress toward the nearest build, used by the baseline to judge trades.
function buildProgress(hand) {
  let best = 0;
  for (const name of ['city', 'settlement', 'road']) {
    const cost = COST[name];
    let have = 0;
    let need = 0;
    for (let r = 0; r < NUM_RES; r++) {
      have += Math.min(hand[r], cost[r]);
      need += cost[r];
    }
    const weight = name === 'road' ? 0.5 : 1;
    best = Math.max(best, weight * have / need);
  }
  return best;
}

function makeBaselinePolicy() {
  return {
    name: 'Baseline',
    kind: 'baseline',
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
      const e = setupRoadToward(st, bestV, function (x) { return vertexPips(s.board, x); });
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
            cities.sort(function (a, b) { return vertexPips(st.board, b) - vertexPips(st.board, a); });
            chosen = { kind: 'city', at: cities[0], trades: trades };
          }
        }
        const spots = legalSettlementSpots(st, p);
        if (!chosen && spots.length > 0) {
          const trades = fundingTrades(st, p, COST.settlement, rates);
          if (trades) {
            spots.sort(function (a, b) { return vertexPips(st.board, b) - vertexPips(st.board, a); });
            chosen = { kind: 'settlement', at: spots[0], trades: trades };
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
            chosen = { kind: 'road', at: bestEdge, trades: trades };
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
      return { accept: accept, dV: dV, reason: accept ? 'gets closer to a build' : 'no progress toward a build' };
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
    }
  };
}
