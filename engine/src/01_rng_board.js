// ===================================================================
// rng: one seeded PRNG (mulberry32) and helpers
// ===================================================================

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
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
    let x = arguments[i] | 0;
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

function shuffleInPlace(rng, array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

// ===================================================================
// board: geometry (fixed) and layout (per seed)
// ===================================================================

const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
const WOOD = 0;
const BRICK = 1;
const SHEEP = 2;
const WHEAT = 3;
const ORE = 4;
const DESERT = 5;
const NUM_RES = 5;
const BANK_START = 19;

const COST = {
  road: [1, 1, 0, 0, 0],
  settlement: [1, 1, 1, 1, 0],
  city: [0, 0, 0, 2, 3]
};

const PIECE_LIMITS = { road: 15, settlement: 5, city: 4 };

// probability of each dice sum 2..12
const SUM_PROB = [0, 0, 1 / 36, 2 / 36, 3 / 36, 4 / 36, 5 / 36, 6 / 36, 5 / 36, 4 / 36, 3 / 36, 2 / 36, 1 / 36];
const PIPS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];

const HEX_ROWS = [
  { r: -2, qs: [0, 1, 2] },
  { r: -1, qs: [-1, 0, 1, 2] },
  { r: 0, qs: [-2, -1, 0, 1, 2] },
  { r: 1, qs: [-2, -1, 0, 1] },
  { r: 2, qs: [-2, -1, 0] }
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
      const angle = Math.PI / 180 * (60 * k - 90);
      const x = hexCenter[h][0] + Math.cos(angle);
      const y = hexCenter[h][1] + Math.sin(angle);
      const key = Math.round(x * 1000) + ',' + Math.round(y * 1000);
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
      const key = lo + '-' + hi;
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
  // coastal edges belong to exactly one hex; sort them around the island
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
  coastal.sort(function (p, q) { return p.angle - q.angle; });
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
    coastalEdges: coastal.map(function (c) { return c.edge; }),
    portEdges: portEdges
  };
}

const GEO = buildGeometry();

// Port types: 0..4 = 2:1 for that resource, 5 = generic 3:1.
const PORT_GENERIC = 5;
const PORT_TYPES = [PORT_GENERIC, PORT_GENERIC, PORT_GENERIC, PORT_GENERIC, WOOD, BRICK, SHEEP, WHEAT, ORE];

const BEGINNER_RES = [
  ORE, SHEEP, WOOD,
  WHEAT, BRICK, SHEEP, BRICK,
  WHEAT, WOOD, DESERT, WOOD, ORE,
  WOOD, ORE, WHEAT, SHEEP,
  BRICK, WHEAT, SHEEP
];
const BEGINNER_NUM = [
  10, 2, 9,
  12, 6, 4, 10,
  9, 11, 0, 3, 8,
  8, 3, 4, 5,
  5, 6, 11
];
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
  // resource weights from scarcity: recipe frequency / pips on this board, mean 1
  const recipeCount = [0, 0, 0, 0, 0];
  for (const name of ['road', 'settlement', 'city']) {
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
  const resWeight = rawWeight.map(function (w) { return w / meanWeight; });
  return {
    hexRes: hexRes,
    hexNum: hexNum,
    ports: ports,
    portOfVertex: portOfVertex,
    desertHex: desertHex,
    hexesByNumber: hexesByNumber,
    resWeight: resWeight,
    pipsOfRes: pipsOfRes
  };
}

function makeBoard(layout, rng) {
  if (layout === 'beginner') {
    return finishLayout(BEGINNER_RES.slice(), BEGINNER_NUM.slice(), BEGINNER_PORTS.slice());
  }
  const resPool = [WOOD, WOOD, WOOD, WOOD, SHEEP, SHEEP, SHEEP, SHEEP, WHEAT, WHEAT, WHEAT, WHEAT,
    BRICK, BRICK, BRICK, ORE, ORE, ORE, DESERT];
  const numPool = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
  for (let attempt = 0; attempt < 10000; attempt++) {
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
  throw new Error('could not build a legal board');
}
