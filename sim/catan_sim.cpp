// catan_sim.cpp: headless C++ port of catan_core.js (engine, scripted baseline,
// MPC solver with scenario dice, max^n setup placement). Same seeds give the same
// boards, dice and decisions as the JavaScript version (checked by cross_check.sh, 21 games, 7 policy mixes).
//
// Build: g++ -O3 -march=native -std=c++17 -pthread catan_sim.cpp -o catan_sim
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_set>
#include <stdexcept>
#include <array>
#include <vector>

using namespace std;

// ------------------------------------------------------------------ rng
struct Rng {
  uint32_t a;
  explicit Rng(uint32_t seed) : a(seed) {}
  double next() {
    a = a + 0x6D2B79F5u;
    uint32_t t = a;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + (t ^ (t >> 7)) * (t | 61u);
    return (double)(t ^ (t >> 14)) / 4294967296.0;
  }
};

static uint32_t hashInts(std::initializer_list<int> xs) {
  uint32_t h = 2166136261u;
  for (int xi : xs) {
    uint32_t x = (uint32_t)xi;
    h = (h ^ (x & 65535u)) * 16777619u;
    h = (h ^ (x >> 16)) * 16777619u;
  }
  h ^= h >> 13;
  h = h * 1540483477u;
  h ^= h >> 15;
  return h;
}

static int randInt(Rng& r, int n) { return (int)floor(r.next() * n); }

template <class T>
static void shuffleInPlace(Rng& r, vector<T>& a) {
  for (int i = (int)a.size() - 1; i > 0; i--) {
    int j = randInt(r, i + 1);
    std::swap(a[i], a[j]);
  }
}

static double jsRound(double x) { return floor(x + 0.5); }

// ------------------------------------------------------------------ constants
enum { WOOD = 0, BRICK = 1, SHEEP = 2, WHEAT = 3, ORE = 4, DESERT = 5 };
const int NUM_RES = 5;
const int BANK_START = 19;
const int COST_ROAD[5] = {1, 1, 0, 0, 0};
const int COST_SETT[5] = {1, 1, 1, 1, 0};
const int COST_CITY[5] = {0, 0, 0, 2, 3};
const int LIMIT_ROAD = 15, LIMIT_SETT = 5, LIMIT_CITY = 4;
const double SUM_PROB[13] = {0, 0, 1 / 36.0, 2 / 36.0, 3 / 36.0, 4 / 36.0, 5 / 36.0, 6 / 36.0, 5 / 36.0, 4 / 36.0, 3 / 36.0, 2 / 36.0, 1 / 36.0};
const int PIPS[13] = {0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1};
const int PORT_GENERIC = 5;
enum { PHASE_SETUP = 0, PHASE_MAIN = 1, PHASE_OVER = 2 };
const int DISCARD_LIMIT = 7;
const int NV = 54, NE = 72, NH = 19;
enum { K_ROAD = 0, K_SETT = 1, K_CITY = 2 };
static const int* costOf(int kind) { return kind == K_ROAD ? COST_ROAD : (kind == K_SETT ? COST_SETT : COST_CITY); }

// ------------------------------------------------------------------ geometry
struct Adj {
  int n = 0;
  int a[6];
  void push_back(int x) { a[n++] = x; }
  const int* begin() const { return a; }
  const int* end() const { return a + n; }
  int size() const { return n; }
};
struct Geo {
  double hexCenter[NH][2];
  double vertexPos[NV][2];
  int hexVerts[NH][6];
  int edgeVerts[NE][2];
  Adj vertHexes[NV], vertVerts[NV], vertEdges[NV], hexNeighbors[NH];
  int portEdges[9];
} G;

static void buildGeometry() {
  int rows[5][6] = {{-2, 0, 1, 2, 99, 99}, {-1, -1, 0, 1, 2, 99}, {0, -2, -1, 0, 1, 2}, {1, -2, -1, 0, 1, 99}, {2, -2, -1, 0, 99, 99}};
  vector<pair<int, int>> hexes;
  for (auto& row : rows)
    for (int i = 1; i < 6; i++)
      if (row[i] != 99) hexes.push_back({row[i], row[0]});
  double s3 = sqrt(3.0);
  for (int h = 0; h < NH; h++) {
    G.hexCenter[h][0] = s3 * (hexes[h].first + hexes[h].second / 2.0);
    G.hexCenter[h][1] = 1.5 * hexes[h].second;
  }
  map<pair<long, long>, int> vkey;
  int nv = 0;
  for (int h = 0; h < NH; h++)
    for (int k = 0; k < 6; k++) {
      double ang = (M_PI / 180) * (60 * k - 90);
      double x = G.hexCenter[h][0] + cos(ang), y = G.hexCenter[h][1] + sin(ang);
      pair<long, long> key = {(long)jsRound(x * 1e3), (long)jsRound(y * 1e3)};
      auto it = vkey.find(key);
      if (it == vkey.end()) {
        vkey[key] = nv;
        G.vertexPos[nv][0] = x;
        G.vertexPos[nv][1] = y;
        nv++;
      }
      G.hexVerts[h][k] = vkey[key];
    }
  map<pair<int, int>, int> ekey;
  int ne = 0;
  vector<array<int, 6>> hexEdges(NH);
  for (int h = 0; h < NH; h++)
    for (int k = 0; k < 6; k++) {
      int a = G.hexVerts[h][k], b = G.hexVerts[h][(k + 1) % 6];
      pair<int, int> key = {min(a, b), max(a, b)};
      auto it = ekey.find(key);
      if (it == ekey.end()) {
        ekey[key] = ne;
        G.edgeVerts[ne][0] = key.first;
        G.edgeVerts[ne][1] = key.second;
        ne++;
      }
      hexEdges[h][k] = ekey[key];
    }
  if (nv != NV || ne != NE) {
    fprintf(stderr, "geometry error %d %d\n", nv, ne);
    exit(1);
  }
  for (int h = 0; h < NH; h++)
    for (int v : G.hexVerts[h]) G.vertHexes[v].push_back(h);
  for (int e = 0; e < NE; e++) {
    int a = G.edgeVerts[e][0], b = G.edgeVerts[e][1];
    G.vertVerts[a].push_back(b);
    G.vertVerts[b].push_back(a);
    G.vertEdges[a].push_back(e);
    G.vertEdges[b].push_back(e);
  }
  for (int h = 0; h < NH; h++)
    for (int g = 0; g < NH; g++) {
      if (g == h) continue;
      int dq = hexes[g].first - hexes[h].first, dr = hexes[g].second - hexes[h].second, ds = -dq - dr;
      if (max(abs(dq), max(abs(dr), abs(ds))) == 1) G.hexNeighbors[h].push_back(g);
    }
  vector<int> cnt(NE, 0);
  for (int h = 0; h < NH; h++)
    for (int e : hexEdges[h]) cnt[e]++;
  vector<pair<double, int>> coastal;
  for (int e = 0; e < NE; e++)
    if (cnt[e] == 1) {
      double mx = (G.vertexPos[G.edgeVerts[e][0]][0] + G.vertexPos[G.edgeVerts[e][1]][0]) / 2;
      double my = (G.vertexPos[G.edgeVerts[e][0]][1] + G.vertexPos[G.edgeVerts[e][1]][1]) / 2;
      coastal.push_back({atan2(my, mx), e});
    }
  stable_sort(coastal.begin(), coastal.end(), [](const pair<double, int>& p, const pair<double, int>& q) { return p.first < q.first; });
  int offs[9] = {0, 3, 7, 10, 13, 17, 20, 23, 27};
  for (int i = 0; i < 9; i++) G.portEdges[i] = coastal[offs[i]].second;
}

// ------------------------------------------------------------------ board
struct Board {
  int hexRes[NH], hexNum[NH];
  int portEdge[9], portType[9];
  int8_t portOfVertex[NV];
  int desertHex;
  vector<int> hexesByNumber[13];
  double resWeight[5];
};

static bool hotAdjacent(const vector<int>& num) {
  for (int h = 0; h < NH; h++) {
    if (!(num[h] == 6 || num[h] == 8)) continue;
    for (int g : G.hexNeighbors[h])
      if (num[g] == 6 || num[g] == 8) return true;
  }
  return false;
}

static Board finishLayout(const vector<int>& res, const vector<int>& num, const vector<int>& ports) {
  Board b;
  for (int h = 0; h < NH; h++) {
    b.hexRes[h] = res[h];
    b.hexNum[h] = num[h];
  }
  memset(b.portOfVertex, -1, sizeof(b.portOfVertex));
  for (int i = 0; i < 9; i++) {
    b.portEdge[i] = G.portEdges[i];
    b.portType[i] = ports[i];
    for (int v : G.edgeVerts[G.portEdges[i]]) b.portOfVertex[v] = (int8_t)ports[i];
  }
  b.desertHex = -1;
  for (int h = 0; h < NH; h++)
    if (res[h] == DESERT) b.desertHex = h;
  for (int h = 0; h < NH; h++)
    if (num[h] > 0) b.hexesByNumber[num[h]].push_back(h);
  double recipe[5] = {0, 0, 0, 0, 0};
  for (int r = 0; r < 5; r++) recipe[r] += COST_ROAD[r];
  for (int r = 0; r < 5; r++) recipe[r] += COST_SETT[r];
  for (int r = 0; r < 5; r++) recipe[r] += COST_CITY[r];
  double pips[5] = {0, 0, 0, 0, 0};
  for (int h = 0; h < NH; h++)
    if (res[h] != DESERT) pips[res[h]] += PIPS[num[h]];
  double raw[5], mean = 0;
  for (int r = 0; r < 5; r++) raw[r] = recipe[r] / pips[r];
  for (int r = 0; r < 5; r++) mean += raw[r] / NUM_RES;
  for (int r = 0; r < 5; r++) b.resWeight[r] = raw[r] / mean;
  return b;
}

static Board makeBoardRandom(Rng& rng) {
  vector<int> resPool = {WOOD, WOOD, WOOD, WOOD, SHEEP, SHEEP, SHEEP, SHEEP, WHEAT, WHEAT, WHEAT, WHEAT, BRICK, BRICK, BRICK, ORE, ORE, ORE, DESERT};
  vector<int> numPool = {2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12};
  vector<int> portPool = {PORT_GENERIC, PORT_GENERIC, PORT_GENERIC, PORT_GENERIC, WOOD, BRICK, SHEEP, WHEAT, ORE};
  for (int attempt = 0; attempt < 10000; attempt++) {
    vector<int> res = resPool;
    shuffleInPlace(rng, res);
    vector<int> nums = numPool;
    shuffleInPlace(rng, nums);
    vector<int> num(NH);
    int next = 0;
    for (int h = 0; h < NH; h++) num[h] = res[h] == DESERT ? 0 : nums[next++];
    if (!hotAdjacent(num)) {
      vector<int> ports = portPool;
      shuffleInPlace(rng, ports);
      return finishLayout(res, num, ports);
    }
  }
  fprintf(stderr, "no legal board\n");
  exit(1);
}

// ------------------------------------------------------------------ state
struct State {
  const Board* board;
  int nP, vpTarget, phase, setupStep;
  bool setupNeedsRoad;
  int lastSetupVertex, cur, turn;
  bool rolled;
  int robber;
  int8_t vOwner[NV], vLevel[NV], eOwner[NE];
  double hand[4 * NUM_RES];
  double bank[NUM_RES];
  int8_t roadsLeft[4], settLeft[4], cityLeft[4], roadLen[4];
  int lrHolder, winner, lastRoll;
};

static State newState(const Board* b, int nP, int vpTarget) {
  State s;
  memset(&s, 0, sizeof(s));
  s.board = b;
  s.nP = nP;
  s.vpTarget = vpTarget;
  s.phase = PHASE_SETUP;
  s.lastSetupVertex = -1;
  s.robber = b->desertHex;
  memset(s.vOwner, -1, sizeof(s.vOwner));
  memset(s.eOwner, -1, sizeof(s.eOwner));
  for (int r = 0; r < 5; r++) s.bank[r] = BANK_START;
  for (int p = 0; p < 4; p++) {
    s.roadsLeft[p] = LIMIT_ROAD;
    s.settLeft[p] = LIMIT_SETT;
    s.cityLeft[p] = LIMIT_CITY;
  }
  s.lrHolder = -1;
  s.winner = -1;
  return s;
}

static uint64_t stateKey(const State& s) {
  uint64_t h = 1469598103934665603ull;
  auto mix = [&](int64_t x) {
    h ^= (uint64_t)x + 0x9E3779B97F4A7C15ull + (h << 6) + (h >> 2);
    h *= 1099511628211ull;
  };
  mix(s.cur);
  mix(s.robber);
  mix(s.phase);
  mix(s.lrHolder);
  for (int i = 0; i < s.nP * NUM_RES; i++) mix((int64_t)jsRound(s.hand[i] * 1e3));
  for (int v = 0; v < NV; v++) mix(s.vOwner[v] >= 0 ? (v * 16 + s.vOwner[v] * 4 + s.vLevel[v]) : -1);
  for (int e = 0; e < NE; e++) mix(s.eOwner[e]);
  return h;
}

static double handTotal(const State& s, int p) {
  double t = 0;
  for (int r = 0; r < NUM_RES; r++) t += s.hand[p * NUM_RES + r];
  return t;
}

static int victoryPoints(const State& s, int p) {
  int vp = (LIMIT_SETT - s.settLeft[p]) + 2 * (LIMIT_CITY - s.cityLeft[p]);
  if (s.lrHolder == p) vp += 2;
  return vp;
}

static bool isSpotFree(const State& s, int v) {
  if (s.vOwner[v] != -1) return false;
  for (int w : G.vertVerts[v])
    if (s.vOwner[w] != -1) return false;
  return true;
}
static bool touchesOwnRoad(const State& s, int p, int v) {
  for (int e : G.vertEdges[v])
    if (s.eOwner[e] == p) return true;
  return false;
}
static bool canBuildSettlementAt(const State& s, int p, int v) { return s.settLeft[p] > 0 && isSpotFree(s, v) && touchesOwnRoad(s, p, v); }
static bool canBuildCityAt(const State& s, int p, int v) { return s.cityLeft[p] > 0 && s.vOwner[v] == p && s.vLevel[v] == 1; }
static bool roadEndpointConnects(const State& s, int p, int v, int via) {
  if (s.vOwner[v] == p) return true;
  if (s.vOwner[v] != -1) return false;
  for (int e : G.vertEdges[v])
    if (e != via && s.eOwner[e] == p) return true;
  return false;
}
static bool canBuildRoadAt(const State& s, int p, int e) {
  if (s.roadsLeft[p] <= 0 || s.eOwner[e] != -1) return false;
  return roadEndpointConnects(s, p, G.edgeVerts[e][0], e) || roadEndpointConnects(s, p, G.edgeVerts[e][1], e);
}
static bool hasResources(const State& s, int p, const int* cost) {
  for (int r = 0; r < NUM_RES; r++)
    if (s.hand[p * NUM_RES + r] < cost[r] - 1e-9) return false;
  return true;
}
static void payToBank(State& s, int p, const int* cost) {
  for (int r = 0; r < NUM_RES; r++) {
    s.hand[p * NUM_RES + r] -= cost[r];
    s.bank[r] += cost[r];
  }
}
static vector<int> legalSettlementSpots(const State& s, int p) {
  vector<int> l;
  for (int v = 0; v < NV; v++)
    if (canBuildSettlementAt(s, p, v)) l.push_back(v);
  return l;
}
static vector<int> legalRoadSpots(const State& s, int p) {
  vector<int> l;
  for (int e = 0; e < NE; e++)
    if (canBuildRoadAt(s, p, e)) l.push_back(e);
  return l;
}
static vector<int> legalCitySpots(const State& s, int p) {
  vector<int> l;
  for (int v = 0; v < NV; v++)
    if (canBuildCityAt(s, p, v)) l.push_back(v);
  return l;
}
static vector<int> legalSetupSettlements(const State& s) {
  vector<int> l;
  for (int v = 0; v < NV; v++)
    if (isSpotFree(s, v)) l.push_back(v);
  return l;
}

struct RoadWalk {
  const State* s;
  int p, best;
  uint8_t used[NE];
};
static void roadWalk(RoadWalk& w, int v, int length) {
  if (length > w.best) w.best = length;
  const State& s = *w.s;
  if (length > 0 && s.vOwner[v] != -1 && s.vOwner[v] != w.p) return;
  for (int e : G.vertEdges[v]) {
    if (s.eOwner[e] != w.p || w.used[e]) continue;
    w.used[e] = 1;
    int a = G.edgeVerts[e][0];
    roadWalk(w, a == v ? G.edgeVerts[e][1] : a, length + 1);
    w.used[e] = 0;
  }
}
static int longestRoadFor(const State& s, int p) {
  bool start[NV];
  memset(start, 0, sizeof(start));
  bool any = false;
  for (int e = 0; e < NE; e++)
    if (s.eOwner[e] == p) {
      any = true;
      start[G.edgeVerts[e][0]] = true;
      start[G.edgeVerts[e][1]] = true;
    }
  if (!any) return 0;
  RoadWalk w;
  w.s = &s;
  w.p = p;
  w.best = 0;
  memset(w.used, 0, sizeof(w.used));
  for (int v = 0; v < NV; v++)
    if (start[v]) roadWalk(w, v, 0);
  return w.best;
}
static void updateLongestRoadHolder(State& s) {
  int maxLen = 0;
  for (int p = 0; p < s.nP; p++) maxLen = max(maxLen, (int)s.roadLen[p]);
  if (maxLen < 5) {
    s.lrHolder = -1;
    return;
  }
  if (s.lrHolder >= 0 && s.roadLen[s.lrHolder] == maxLen) return;
  int count = 0, who = -1;
  for (int p = 0; p < s.nP; p++)
    if (s.roadLen[p] == maxLen) {
      count++;
      who = p;
    }
  s.lrHolder = count == 1 ? who : -1;
}
static void recomputeRoads(State& s, const vector<int>& players) {
  for (int p : players) s.roadLen[p] = (int8_t)longestRoadFor(s, p);
  updateLongestRoadHolder(s);
}
static void checkWinner(State& s) {
  if (s.phase != PHASE_MAIN) return;
  if (victoryPoints(s, s.cur) >= s.vpTarget) {
    s.winner = s.cur;
    s.phase = PHASE_OVER;
  }
}
static void doSetupSettlement(State& s, int v) {
  int p = s.cur;
  s.vOwner[v] = p;
  s.vLevel[v] = 1;
  s.settLeft[p]--;
  s.lastSetupVertex = v;
  s.setupNeedsRoad = true;
  if (s.setupStep >= s.nP)
    for (int h : G.vertHexes[v]) {
      int r = s.board->hexRes[h];
      if (r != DESERT && s.bank[r] >= 1) {
        s.hand[p * NUM_RES + r] += 1;
        s.bank[r] -= 1;
      }
    }
}
static void doSetupRoad(State& s, int e) {
  int p = s.cur;
  s.eOwner[e] = p;
  s.roadsLeft[p]--;
  s.setupNeedsRoad = false;
  recomputeRoads(s, {p});
  s.setupStep++;
  int total = 2 * s.nP;
  if (s.setupStep >= total) {
    s.phase = PHASE_MAIN;
    s.cur = 0;
    s.rolled = false;
    s.turn = 0;
    vector<int> all;
    for (int q = 0; q < s.nP; q++) all.push_back(q);
    recomputeRoads(s, all);
  } else {
    int k = s.setupStep;
    s.cur = k < s.nP ? k : 2 * s.nP - 1 - k;
  }
}
static void doBuild(State& s, int kind, int at) {
  int p = s.cur;
  if (kind == K_ROAD) {
    payToBank(s, p, COST_ROAD);
    s.eOwner[at] = p;
    s.roadsLeft[p]--;
    recomputeRoads(s, {p});
  } else if (kind == K_SETT) {
    payToBank(s, p, COST_SETT);
    s.vOwner[at] = p;
    s.vLevel[at] = 1;
    s.settLeft[p]--;
    vector<int> aff;
    for (int q = 0; q < s.nP; q++)
      if (q != p && s.roadLen[q] >= 2) aff.push_back(q);
    if (!aff.empty()) recomputeRoads(s, aff);
  } else {
    payToBank(s, p, COST_CITY);
    s.vLevel[at] = 2;
    s.cityLeft[p]--;
    s.settLeft[p]++;
  }
  checkWinner(s);
}
static void bankRates(const State& s, int p, int rates[5]) {
  for (int r = 0; r < 5; r++) rates[r] = 4;
  for (int v = 0; v < NV; v++) {
    if (s.vOwner[v] != p) continue;
    int port = s.board->portOfVertex[v];
    if (port == PORT_GENERIC) {
      for (int r = 0; r < 5; r++)
        if (rates[r] > 3) rates[r] = 3;
    } else if (port >= 0)
      rates[port] = 2;
  }
}
static int bankRate(const State& s, int p, int r) {
  int rate = 4;
  for (int v = 0; v < NV; v++) {
    if (s.vOwner[v] != p) continue;
    int port = s.board->portOfVertex[v];
    if (port == r) return 2;
    if (port == PORT_GENERIC) rate = 3;
  }
  return rate;
}
static void doBankTrade(State& s, int p, int give, int get, int rate) {
  s.hand[p * NUM_RES + give] -= rate;
  s.bank[give] += rate;
  s.hand[p * NUM_RES + get] += 1;
  s.bank[get] -= 1;
}
static void produce(State& s, int sum) {
  double owed[4 * NUM_RES];
  memset(owed, 0, sizeof(owed));
  for (int h : s.board->hexesByNumber[sum]) {
    if (h == s.robber) continue;
    int r = s.board->hexRes[h];
    for (int v : G.hexVerts[h]) {
      int o = s.vOwner[v];
      if (o >= 0) owed[o * NUM_RES + r] += s.vLevel[v];
    }
  }
  for (int r = 0; r < NUM_RES; r++) {
    double total = 0;
    int playersOwed = 0, only = -1;
    for (int p = 0; p < s.nP; p++) {
      double a = owed[p * NUM_RES + r];
      if (a > 0) {
        total += a;
        playersOwed++;
        only = p;
      }
    }
    if (total == 0) continue;
    if (total <= s.bank[r]) {
      for (int p = 0; p < s.nP; p++) s.hand[p * NUM_RES + r] += owed[p * NUM_RES + r];
      s.bank[r] -= total;
    } else if (playersOwed == 1) {
      s.hand[only * NUM_RES + r] += s.bank[r];
      s.bank[r] = 0;
    }
  }
}
static void produceExpected(State& s, int onlyPlayer) {
  double owed[4 * NUM_RES];
  memset(owed, 0, sizeof(owed));
  for (int h = 0; h < NH; h++) {
    int num = s.board->hexNum[h];
    if (num == 0 || h == s.robber) continue;
    int r = s.board->hexRes[h];
    double prob = SUM_PROB[num];
    for (int v : G.hexVerts[h]) {
      int o = s.vOwner[v];
      if (o < 0) continue;
      if (onlyPlayer >= 0 && onlyPlayer != o) continue;
      owed[o * NUM_RES + r] += prob * s.vLevel[v];
    }
  }
  for (int r = 0; r < NUM_RES; r++) {
    double total = 0;
    for (int p = 0; p < s.nP; p++) total += owed[p * NUM_RES + r];
    if (total <= 0) continue;
    double scale = total <= s.bank[r] ? 1 : s.bank[r] / total;
    for (int p = 0; p < s.nP; p++) {
      double amount = owed[p * NUM_RES + r] * scale;
      s.hand[p * NUM_RES + r] += amount;
      s.bank[r] -= amount;
    }
  }
}
static int discardCount(const State& s, int p) {
  int total = (int)jsRound(handTotal(s, p));
  return total > DISCARD_LIMIT ? total / 2 : 0;
}
static void doDiscard(State& s, int p, const int cards[5]) {
  for (int r = 0; r < NUM_RES; r++) {
    s.hand[p * NUM_RES + r] -= cards[r];
    s.bank[r] += cards[r];
  }
}
static vector<int> robberVictims(const State& s, int hex, int roller) {
  vector<int> v;
  for (int x : G.hexVerts[hex]) {
    int o = s.vOwner[x];
    if (o >= 0 && o != roller && find(v.begin(), v.end(), o) == v.end() && handTotal(s, o) >= 1 - 1e-9) v.push_back(o);
  }
  sort(v.begin(), v.end());
  return v;
}
static void doRobber(State& s, int hex, int victim, int stolen) {
  s.robber = hex;
  if (victim >= 0 && stolen >= 0) {
    s.hand[victim * NUM_RES + stolen] -= 1;
    s.hand[s.cur * NUM_RES + stolen] += 1;
  }
}
static void doEndTurn(State& s) {
  s.cur = (s.cur + 1) % s.nP;
  s.turn++;
  s.rolled = false;
  checkWinner(s);
}

static void checkInvariants(const State& s) {
  for (int r = 0; r < NUM_RES; r++) {
    double total = s.bank[r];
    if (s.bank[r] < -1e-9) throw runtime_error("bank negative");
    for (int p = 0; p < s.nP; p++) {
      if (s.hand[p * NUM_RES + r] < -1e-9) throw runtime_error("negative hand");
      total += s.hand[p * NUM_RES + r];
    }
    if (fabs(total - BANK_START) > 1e-6) throw runtime_error("resources not conserved");
  }
  for (int p = 0; p < s.nP; p++) {
    int sett = 0, city = 0, roads = 0;
    for (int v = 0; v < NV; v++)
      if (s.vOwner[v] == p) (s.vLevel[v] == 1 ? sett : city)++;
    for (int e = 0; e < NE; e++)
      if (s.eOwner[e] == p) roads++;
    if (sett != LIMIT_SETT - s.settLeft[p] || city != LIMIT_CITY - s.cityLeft[p] || roads != LIMIT_ROAD - s.roadsLeft[p]) throw runtime_error("piece count mismatch");
    if (longestRoadFor(s, p) != s.roadLen[p]) throw runtime_error("longest road stale");
  }
  for (int v = 0; v < NV; v++)
    if (s.vOwner[v] >= 0)
      for (int w : G.vertVerts[v])
        if (s.vOwner[w] >= 0) throw runtime_error("distance rule");
}

// ------------------------------------------------------------------ evaluator
struct Params {
  double alpha = 2, beta = 0.3, gamma = 0.2, kappa = 0.3, eta = 1, winBonus = 100;
  bool vpOnly = false;
  bool flatWeights = false;
  bool absolute = false;  // team design "just win": J = own value, not the gap to the best rival
};
const int CARD_CAP[5] = {1, 1, 1, 2, 3};

static void cardUnitValues(const State& s, int p, double units[5]) {
  int rates[5];
  bankRates(s, p, rates);
  for (int r = 0; r < 5; r++) units[r] = s.board->resWeight[r] + 1 * (1.0 / rates[r] - 1.0 / 4);
}
static void cardUnitValuesP(const State& s, int p, const Params& prm, double units[5]) {
  if (!prm.flatWeights) {
    cardUnitValues(s, p, units);
    return;
  }
  int rates[5];
  bankRates(s, p, rates);
  for (int r = 0; r < 5; r++) units[r] = 1.0 + 1 * (1.0 / rates[r] - 1.0 / 4);
}
static double handCardValue(const State& s, int p, const double* u) {
  double t = 0;
  for (int r = 0; r < 5; r++) t += u[r] * min(s.hand[p * NUM_RES + r], (double)CARD_CAP[r]);
  return t;
}
static void networkDistances(const State& s, int p, int8_t dist[NV], bool stopAtTwoFirst) {
  memset(dist, -1, NV);
  int queue[NV * 2], qn = 0;
  for (int v = 0; v < NV; v++) {
    bool on = s.vOwner[v] == p;
    if (!on && s.vOwner[v] == -1) on = touchesOwnRoad(s, p, v);
    if (on) {
      dist[v] = 0;
      queue[qn++] = v;
    }
  }
  int head = 0;
  while (head < qn) {
    int v = queue[head++];
    if (dist[v] >= 2) continue;
    if (s.vOwner[v] != -1 && s.vOwner[v] != p) continue;
    for (int e : G.vertEdges[v]) {
      if (s.eOwner[e] != -1 && s.eOwner[e] != p) continue;
      int a = G.edgeVerts[e][0];
      int w = a == v ? G.edgeVerts[e][1] : a;
      if (dist[w] == -1) {
        dist[w] = dist[v] + 1;
        queue[qn++] = w;
      }
    }
  }
  (void)stopAtTwoFirst;
}
static double bestReachableSpotValue(const State& s, int p, const double* u, const int8_t* dist) {
  if (s.settLeft[p] <= 0) return 0;
  double best = 0;
  for (int v = 0; v < NV; v++) {
    if (dist[v] < 0 || !isSpotFree(s, v)) continue;
    double prod = 0;
    for (int h : G.vertHexes[v]) {
      int num = s.board->hexNum[h];
      if (num > 0 && h != s.robber) prod += SUM_PROB[num] * u[s.board->hexRes[h]];
    }
    double value = prod * s.nP * pow(0.5, dist[v]);
    if (value > best) best = value;
  }
  return best;
}
static double weightedProductionPerRound(const State& s, int p, const double* u) {
  double perRoll[5] = {0, 0, 0, 0, 0};
  for (int v = 0; v < NV; v++) {
    if (s.vOwner[v] != p) continue;
    int level = s.vLevel[v];
    for (int h : G.vertHexes[v]) {
      int num = s.board->hexNum[h];
      if (num == 0 || h == s.robber) continue;
      perRoll[s.board->hexRes[h]] += SUM_PROB[num] * level;
    }
  }
  double total = 0;
  for (int r = 0; r < 5; r++) total += perRoll[r] * u[r];
  return total * s.nP;
}
static int openSpotsWithinTwoRoads(const State& s, const int8_t* dist) {
  int c = 0;
  for (int v = 0; v < NV; v++)
    if (dist[v] >= 0 && isSpotFree(s, v)) c++;
  return c;
}
static double playerValue(const State& s, int p, const Params& prm) {
  double vp = victoryPoints(s, p);
  double win = vp >= s.vpTarget ? prm.winBonus : 0;
  if (prm.vpOnly) return vp + 0 + 0 + 0 + 0 + win;
  double u[5];
  cardUnitValuesP(s, p, prm, u);
  int8_t dist[NV];
  networkDistances(s, p, dist, false);
  double prod = prm.alpha * weightedProductionPerRound(s, p, u);
  double spots = prm.beta * openSpotsWithinTwoRoads(s, dist);
  double total = handTotal(s, p);
  double cards = -prm.gamma * (total > DISCARD_LIMIT ? total - DISCARD_LIMIT : 0);
  double hand = (prm.kappa > 0 ? prm.kappa * handCardValue(s, p, u) : 0) + (prm.eta > 0 ? prm.eta * bestReachableSpotValue(s, p, u, dist) : 0);
  return vp + prod + spots + cards + hand + win;
}
static void relativeValues(const State& s, const Params& prm, double w[4]) {
  double values[4];
  for (int p = 0; p < s.nP; p++) values[p] = playerValue(s, p, prm);
  if (prm.absolute) {
    for (int i = 0; i < s.nP; i++) w[i] = values[i];
    return;
  }
  for (int i = 0; i < s.nP; i++) {
    double best = -INFINITY;
    for (int j = 0; j < s.nP; j++)
      if (j != i && values[j] > best) best = values[j];
    w[i] = values[i] - best;
  }
}
static double relativeValue(const State& s, int p, const Params& prm) {
  double w[4];
  relativeValues(s, prm, w);
  return w[p];
}

// ------------------------------------------------------------------ plans
struct Action {
  int type;  // 0 bank, 1 build
  int kind, at, give, get;
};
struct Trade {
  int give, get, rate;
};
struct Plan {
  vector<Action> actions;
  State state;
  int kind;  // 0 save, 1 toward, 2 build
  double score;
};
struct PlanOpts {
  int maxPlans, spotsPerType, maxBuilds;
  bool towardTargets;
};
const int INF = 1 << 29;

static bool fundingTrades(const State& s, int p, const int* cost, const int rates[5], vector<Trade>& out) {
  double hand[5], bank[5];
  for (int r = 0; r < 5; r++) {
    hand[r] = s.hand[p * NUM_RES + r];
    bank[r] = s.bank[r];
  }
  out.clear();
  for (int guard = 0; guard < 10; guard++) {
    int missing = -1;
    for (int r = 0; r < 5; r++)
      if (hand[r] < cost[r] - 1e-9) {
        missing = r;
        break;
      }
    if (missing < 0) return true;
    if (bank[missing] < 1 - 1e-9) return false;
    int bestGive = -1;
    double bestLeft = -INFINITY;
    for (int r = 0; r < 5; r++) {
      if (r == missing) continue;
      double surplus = hand[r] - cost[r];
      if (surplus < rates[r] - 1e-9) continue;
      double left = surplus - rates[r];
      bool better = left > bestLeft + 1e-9 || (fabs(left - bestLeft) <= 1e-9 && bestGive >= 0 && rates[r] < rates[bestGive]);
      if (better) {
        bestLeft = left;
        bestGive = r;
      }
    }
    if (bestGive < 0) return false;
    hand[bestGive] -= rates[bestGive];
    bank[bestGive] += rates[bestGive];
    hand[missing] += 1;
    bank[missing] -= 1;
    out.push_back({bestGive, missing, rates[bestGive]});
  }
  return false;
}
static void tradesTowardTarget(const State& s, int p, const int* cost, const int rates[5], vector<Trade>& out) {
  double hand[5], bank[5];
  for (int r = 0; r < 5; r++) {
    hand[r] = s.hand[p * NUM_RES + r];
    bank[r] = s.bank[r];
  }
  out.clear();
  for (int guard = 0; guard < 6; guard++) {
    int missing = -1;
    for (int r = 0; r < 5; r++)
      if (hand[r] < cost[r] - 1e-9 && bank[r] >= 1 - 1e-9) {
        missing = r;
        break;
      }
    if (missing < 0) break;
    int bestGive = -1;
    double bestLeft = -INFINITY;
    for (int r = 0; r < 5; r++) {
      if (r == missing) continue;
      double surplus = hand[r] - cost[r];
      if (surplus < rates[r] - 1e-9) continue;
      double left = surplus - rates[r];
      if (left > bestLeft + 1e-9) {
        bestLeft = left;
        bestGive = r;
      }
    }
    if (bestGive < 0) break;
    hand[bestGive] -= rates[bestGive];
    bank[bestGive] += rates[bestGive];
    hand[missing] += 1;
    bank[missing] -= 1;
    out.push_back({bestGive, missing, rates[bestGive]});
  }
}
struct BuildOption {
  int kind, at;
  const vector<Trade>* trades;
};

typedef std::function<double(const State&)> ScoreFn;

static vector<Plan> generatePlans(const State& s, int p, const PlanOpts& o, const ScoreFn& score) {
  unordered_set<uint64_t> seen;
  vector<Plan> results;
  results.reserve(64);
  Plan save{{}, s, 0, score(s)};
  seen.insert(stateKey(s));
  results.push_back(save);
  vector<Plan> toward;
  if (o.towardTargets) {
    int rates[5];
    bankRates(s, p, rates);
    const int* targets[2] = {COST_CITY, COST_SETT};
    for (int t = 0; t < 2; t++) {
      if (hasResources(s, p, targets[t])) continue;
      vector<Trade> trades;
      tradesTowardTarget(s, p, targets[t], rates, trades);
      if (trades.empty()) continue;
      State st = s;
      for (auto& tr : trades) doBankTrade(st, p, tr.give, tr.get, tr.rate);
      uint64_t key = stateKey(st);
      if (seen.count(key)) continue;
      Plan plan;
      for (auto& tr : trades) plan.actions.push_back({0, 0, 0, tr.give, tr.get});
      plan.state = st;
      plan.kind = 1;
      plan.score = score(st);
      seen.insert(key);
      toward.push_back(plan);
    }
  }
  vector<Plan> frontier;
  frontier.push_back(save);
  auto desc = [](const Plan& a, const Plan& b) { return a.score > b.score; };
  for (int depth = 1; depth <= o.maxBuilds; depth++) {
    vector<Plan> next;
    for (const Plan& node : frontier) {
      if (node.state.phase == PHASE_OVER) continue;
      const State& ns = node.state;
      int rates[5];
      bankRates(ns, p, rates);
      vector<Trade> tCity, tSett, tRoad;
      struct Item {
        int kind, at;
        const vector<Trade>* trades;
        State state;
        double score;
      };
      vector<Item> byType[3];
      if (ns.cityLeft[p] > 0) {
        vector<int> spots = legalCitySpots(ns, p);
        if (!spots.empty() && fundingTrades(ns, p, COST_CITY, rates, tCity))
          for (int v : spots) {
            State st = ns;
            for (auto& tr : tCity) doBankTrade(st, p, tr.give, tr.get, tr.rate);
            doBuild(st, K_CITY, v);
            byType[K_CITY].push_back({K_CITY, v, &tCity, st, score(st)});
          }
      }
      if (ns.settLeft[p] > 0) {
        vector<int> spots = legalSettlementSpots(ns, p);
        if (!spots.empty() && fundingTrades(ns, p, COST_SETT, rates, tSett))
          for (int v : spots) {
            State st = ns;
            for (auto& tr : tSett) doBankTrade(st, p, tr.give, tr.get, tr.rate);
            doBuild(st, K_SETT, v);
            byType[K_SETT].push_back({K_SETT, v, &tSett, st, score(st)});
          }
      }
      if (ns.roadsLeft[p] > 0) {
        vector<int> spots = legalRoadSpots(ns, p);
        if (!spots.empty() && fundingTrades(ns, p, COST_ROAD, rates, tRoad))
          for (int e : spots) {
            State st = ns;
            for (auto& tr : tRoad) doBankTrade(st, p, tr.give, tr.get, tr.rate);
            doBuild(st, K_ROAD, e);
            byType[K_ROAD].push_back({K_ROAD, e, &tRoad, st, score(st)});
          }
      }
      int order[3] = {K_CITY, K_SETT, K_ROAD};
      for (int kind : order) {
        auto& list = byType[kind];
        stable_sort(list.begin(), list.end(), [](const Item& a, const Item& b) { return a.score > b.score; });
        int limit = min((int)list.size(), o.spotsPerType);
        for (int i = 0; i < limit; i++) {
          uint64_t key = stateKey(list[i].state);
          if (seen.count(key)) continue;
          Plan plan;
          plan.actions = node.actions;
          for (auto& tr : *list[i].trades) plan.actions.push_back({0, 0, 0, tr.give, tr.get});
          plan.actions.push_back({1, list[i].kind, list[i].at, 0, 0});
          plan.state = list[i].state;
          plan.kind = 2;
          plan.score = list[i].score;
          seen.insert(key);
          next.push_back(plan);
          results.push_back(plan);
        }
      }
    }
    stable_sort(next.begin(), next.end(), desc);
    if ((int)next.size() > o.maxPlans) next.resize(o.maxPlans);
    frontier.swap(next);
    if (frontier.empty()) break;
  }
  vector<Plan> builds(results.begin() + 1, results.end());
  stable_sort(builds.begin(), builds.end(), desc);
  vector<Plan> kept;
  kept.push_back(save);
  for (auto& plan : toward)
    if ((int)kept.size() < o.maxPlans) kept.push_back(plan);
  for (auto& plan : builds) {
    if ((int)kept.size() >= o.maxPlans) break;
    kept.push_back(plan);
  }
  stable_sort(kept.begin(), kept.end(), desc);
  return kept;
}

// ------------------------------------------------------------------ discards / robber
const int KEEP_NEED[5] = {1, 1, 1, 2, 3};
static void cheapDiscard(const State& s, int p, int cards[5]) {
  int k = discardCount(s, p);
  double hand[5];
  for (int r = 0; r < 5; r++) {
    hand[r] = s.hand[p * NUM_RES + r];
    cards[r] = 0;
  }
  for (int i = 0; i < k; i++) {
    int best = -1;
    double bestExcess = -INFINITY;
    for (int r = 0; r < 5; r++) {
      if (hand[r] < 1 - 1e-9) continue;
      double excess = hand[r] - KEEP_NEED[r];
      bool better = excess > bestExcess || (excess == bestExcess && best >= 0 && s.board->resWeight[r] < s.board->resWeight[best]);
      if (better) {
        bestExcess = excess;
        best = r;
      }
    }
    hand[best] -= 1;
    cards[best] += 1;
  }
}
const PlanOpts SMALL_PLAN_OPTS = {4, 2, 2, false};
static double ownLookaheadValue(const State& s, int p, const Params& prm) {
  State st = s;
  for (int k = 0; k < st.nP; k++) produceExpected(st, p);
  st.cur = p;
  st.rolled = true;
  if (st.phase == PHASE_OVER) return relativeValue(st, p, prm);
  auto plans = generatePlans(st, p, SMALL_PLAN_OPTS, [&](const State& x) { return relativeValue(x, p, prm); });
  return plans[0].score;
}
static void lookaheadDiscard(const State& s, int p, const Params& prm, int best[5]) {
  int k = discardCount(s, p);
  int hand[5];
  for (int r = 0; r < 5; r++) hand[r] = (int)jsRound(s.hand[p * NUM_RES + r]);
  vector<array<int, 5>> options;
  array<int, 5> cur = {0, 0, 0, 0, 0};
  std::function<void(int, int)> rec = [&](int r, int left) {
    if (r == NUM_RES) {
      if (left == 0) options.push_back(cur);
      return;
    }
    int maxTake = min(left, hand[r]);
    for (int take = 0; take <= maxTake; take++) {
      cur[r] = take;
      rec(r + 1, left - take);
    }
    cur[r] = 0;
  };
  rec(0, k);
  double bestValue = -INFINITY;
  bool found = false;
  for (auto& c : options) {
    State st = s;
    doDiscard(st, p, c.data());
    double v = ownLookaheadValue(st, p, prm);
    if (v > bestValue + 1e-9) {
      bestValue = v;
      for (int r = 0; r < 5; r++) best[r] = c[r];
      found = true;
    }
  }
  if (!found) cheapDiscard(s, p, best);
}
static pair<int, int> chooseRobberByValue(const State& s, int roller, const Params& prm, const ScoreFn* objective) {
  int bestHex = -1;
  double bestScore = -INFINITY;
  for (int h = 0; h < NH; h++) {
    if (h == s.robber) continue;
    State st = s;
    st.robber = h;
    double value = objective ? (*objective)(st) : relativeValue(st, roller, prm);
    if (value > bestScore + 1e-9) {
      bestScore = value;
      bestHex = h;
    }
  }
  vector<int> victims = robberVictims(s, bestHex, roller);
  int victim = -1;
  double vv = -INFINITY;
  for (int q : victims) {
    double value = playerValue(s, q, prm);
    if (value > vv + 1e-9) {
      vv = value;
      victim = q;
    }
  }
  return {bestHex, victim};
}
static int vertexPips(const Board& b, int v) {
  int t = 0;
  for (int h : G.vertHexes[v]) t += PIPS[b.hexNum[h]];
  return t;
}
static int setupRoadToward(const State& s, int v, const std::function<double(int)>& spotScore) {
  int bestEdge = -1;
  double bestScore = -INFINITY;
  for (int e : G.vertEdges[v]) {
    if (s.eOwner[e] != -1) continue;
    int a = G.edgeVerts[e][0];
    int w = a == v ? G.edgeVerts[e][1] : a;
    double score = 0;
    for (int x : G.vertVerts[w])
      if (x != v && isSpotFree(s, x)) score = max(score, spotScore(x));
    if (score > bestScore) {
      bestScore = score;
      bestEdge = e;
    }
  }
  return bestEdge;
}

// ------------------------------------------------------------------ setup optimizer
static double vertexScoreTotal(const State& s, int p, int v) {
  const Board& b = *s.board;
  double production = 0;
  bool gives[5] = {false, false, false, false, false};
  double pipsOfRes[5] = {0, 0, 0, 0, 0};
  for (int h : G.vertHexes[v]) {
    int r = b.hexRes[h];
    if (r == DESERT) continue;
    production += PIPS[b.hexNum[h]] * b.resWeight[r];
    gives[r] = true;
    pipsOfRes[r] += PIPS[b.hexNum[h]];
  }
  int distinct = 0;
  for (int r = 0; r < 5; r++)
    if (gives[r]) distinct++;
  double diversity = 0.5 * distinct;
  bool had[5] = {false, false, false, false, false};
  for (int w = 0; w < NV; w++) {
    if (s.vOwner[w] != p) continue;
    for (int h : G.vertHexes[w])
      if (b.hexRes[h] != DESERT) had[b.hexRes[h]] = true;
  }
  bool after[5];
  for (int r = 0; r < 5; r++) after[r] = had[r] || gives[r];
  double pairs = 0;
  if (after[WOOD] && after[BRICK] && !(had[WOOD] && had[BRICK])) pairs += 1;
  if (after[ORE] && after[WHEAT] && !(had[ORE] && had[WHEAT])) pairs += 1;
  double port = 0;
  int pt = b.portOfVertex[v];
  if (pt == PORT_GENERIC)
    port = 1;
  else if (pt >= 0) {
    double own = pipsOfRes[pt];
    for (int w = 0; w < NV; w++) {
      if (s.vOwner[w] != p) continue;
      for (int h : G.vertHexes[w])
        if (b.hexRes[h] == pt) own += PIPS[b.hexNum[h]];
    }
    port = 0.3 * own;
  }
  return production + diversity + pairs + port;
}
struct SetupPick {
  State state;
  int v, e;
};
static SetupPick setupPick(const State& s, int v) {
  int p = s.cur;
  State st = s;
  doSetupSettlement(st, v);
  int e = setupRoadToward(st, v, [&](int x) { return vertexScoreTotal(st, p, x); });
  doSetupRoad(st, e);
  return {st, v, e};
}
static vector<pair<int, double>> topSetupCandidates(const State& s, int count) {
  int p = s.cur;
  vector<pair<int, double>> list;
  for (int v : legalSetupSettlements(s)) list.push_back({v, vertexScoreTotal(s, p, v)});
  stable_sort(list.begin(), list.end(), [](const pair<int, double>& a, const pair<int, double>& b) {
    if (b.second - a.second != 0) return b.second - a.second < 0;
    return a.first < b.first;
  });
  if ((int)list.size() > count) list.resize(count);
  return list;
}
static State completeSetupGreedily(const State& s) {
  State st = s;
  while (st.phase == PHASE_SETUP) st = setupPick(st, topSetupCandidates(st, 1)[0].first).state;
  return st;
}
static void setupSearch(const State& s, int depth, const Params& prm, double out[4]) {
  if (s.phase != PHASE_SETUP) {
    relativeValues(s, prm, out);
    return;
  }
  if (depth == 0) {
    relativeValues(completeSetupGreedily(s), prm, out);
    return;
  }
  int p = s.cur;
  bool have = false;
  double best[4];
  for (auto& c : topSetupCandidates(s, 12)) {
    double val[4];
    setupSearch(setupPick(s, c.first).state, depth - 1, prm, val);
    if (!have || val[p] > best[p] + 1e-12) {
      memcpy(best, val, sizeof(best));
      have = true;
    }
  }
  memcpy(out, best, sizeof(best));
}
static pair<int, int> chooseSetupMaxn(const State& s, const Params& prm, int maxDepth) {
  int p = s.cur;
  auto cands = topSetupCandidates(s, 12);
  int bestV = cands[0].first;
  for (int depth = 1; depth <= maxDepth; depth++) {
    int db = -1;
    double dv = -INFINITY;
    for (auto& c : cands) {
      double val[4];
      setupSearch(setupPick(s, c.first).state, depth - 1, prm, val);
      if (val[p] > dv + 1e-12) {
        dv = val[p];
        db = c.first;
      }
    }
    bestV = db;
  }
  SetupPick pk = setupPick(s, bestV);
  return {bestV, pk.e};
}
static pair<int, int> chooseSetupPips(const State& s) {
  int bestV = -1, bestPips = -1;
  for (int v : legalSetupSettlements(s)) {
    int pp = vertexPips(*s.board, v);
    if (pp > bestPips) {
      bestPips = pp;
      bestV = v;
    }
  }
  State st = s;
  doSetupSettlement(st, bestV);
  int e = setupRoadToward(st, bestV, [&](int x) { return (double)vertexPips(*s.board, x); });
  return {bestV, e};
}

// ------------------------------------------------------------------ solver
struct SolverCfg {
  int N = 1, K = 16, M = 8, oppM = 6;
  bool paranoid = false;
  bool nominal = false;
  bool expDiscard = false;
  int spotsPerType = 3;  // team design: expected loss from a 7 when holding more than 7 cards
  int branchDepth = INF;  // own decisions at depth >= branchDepth follow the one-step best plan
  Params params;
  uint32_t seed = 0;
};
struct Scenario {
  vector<int8_t> dice;
  vector<double> steal;
};
struct Ctx {
  const SolverCfg* cfg;
  int root, N, nP;
  long nodes;
  const Scenario* scenario;
  PlanOpts rootOpts, oppOpts;
};
struct Val {
  double w[4];
};

static Val leafValue(const State& s, Ctx& c) {
  c.nodes++;
  Val v;
  relativeValues(s, c.cfg->params, v.w);
  return v;
}
static Val afterTurn(const State& s, Ctx& c, int depth, int ri);
static Val rootDecision(const State& s, Ctx& c, int depth, int ri);

static void resolveSevenInTree(State& s, Ctx& c, double stealU) {
  for (int q = 0; q < s.nP; q++)
    if (discardCount(s, q) > 0) {
      int cards[5];
      cheapDiscard(s, q, cards);
      doDiscard(s, q, cards);
    }
  int roller = s.cur;
  pair<int, int> choice;
  if (roller != c.root && c.cfg->paranoid) {
    int root = c.root;
    const Params& prm = c.cfg->params;
    ScoreFn obj = [&](const State& st) { return -relativeValue(st, root, prm); };
    choice = chooseRobberByValue(s, roller, prm, &obj);
  } else
    choice = chooseRobberByValue(s, roller, c.cfg->params, nullptr);
  int victim = choice.second;
  if (victim < 0) {
    doRobber(s, choice.first, -1, -1);
    return;
  }
  int total = (int)jsRound(handTotal(s, victim));
  int pick = (int)floor(stealU * total);
  int stolen = -1;
  for (int r = 0; r < 5; r++) {
    int count = (int)jsRound(s.hand[victim * NUM_RES + r]);
    if (pick < count) {
      stolen = r;
      break;
    }
    pick -= count;
  }
  doRobber(s, choice.first, victim, stolen);
}
static Val opponentDecision(const State& s, Ctx& c, int depth, int ri) {
  c.nodes++;
  int mover = s.cur;
  const Params& prm = c.cfg->params;
  int root = c.root;
  ScoreFn fn;
  if (c.cfg->paranoid)
    fn = [&](const State& st) { return -relativeValue(st, root, prm); };
  else
    fn = [&](const State& st) { return relativeValue(st, mover, prm); };
  auto plans = generatePlans(s, mover, c.oppOpts, fn);
  return afterTurn(plans[0].state, c, depth, ri);
}
static Val turnStart(const State& s, Ctx& c, int depth, int ri) {
  c.nodes++;
  State st = s;
  st.rolled = true;
  if (c.cfg->nominal) {
    produceExpected(st, -1);
    st.lastRoll = 0;
    if (c.cfg->expDiscard)
      for (int q = 0; q < st.nP; q++) {
        double total = handTotal(st, q);
        if (total <= DISCARD_LIMIT) continue;
        double factor = 1.0 - (1.0 / 6.0) * floor(total / 2) / total;
        for (int r = 0; r < NUM_RES; r++) {
          double lost = st.hand[q * NUM_RES + r] * (1 - factor);
          st.hand[q * NUM_RES + r] -= lost;
          st.bank[r] += lost;
        }
      }
  } else {
    int sum = c.scenario->dice[ri];
    st.lastRoll = sum;
    if (sum == 7)
      resolveSevenInTree(st, c, c.scenario->steal[ri]);
    else
      produce(st, sum);
  }
  if (st.cur == c.root) return rootDecision(st, c, depth, ri + 1);
  return opponentDecision(st, c, depth, ri + 1);
}
static Val afterTurn(const State& s, Ctx& c, int depth, int ri) {
  if (s.phase == PHASE_OVER || depth > c.N) return leafValue(s, c);
  State st = s;
  doEndTurn(st);
  if (st.phase == PHASE_OVER) return leafValue(st, c);
  return turnStart(st, c, depth, ri);
}
static Val rootDecision(const State& s, Ctx& c, int depth, int ri) {
  c.nodes++;
  int root = c.root;
  const Params& prm = c.cfg->params;
  auto plans = generatePlans(s, root, c.rootOpts, [&](const State& st) { return relativeValue(st, root, prm); });
  if (depth >= c.N) return leafValue(plans[0].state, c);
  if (depth >= c.cfg->branchDepth) return afterTurn(plans[0].state, c, depth + 1, ri);
  bool have = false;
  Val best;
  for (auto& plan : plans) {
    Val v = afterTurn(plan.state, c, depth + 1, ri);
    if (!have || v.w[root] > best.w[root] + 1e-12) {
      best = v;
      have = true;
    }
  }
  return best;
}
struct SolveResult {
  vector<Action> actions;
  double value;
  long nodes;
  int candidates;
};
static SolveResult solveFixed(const State& s, const SolverCfg& cfg) {
  int root = s.cur;
  Ctx c;
  c.cfg = &cfg;
  c.root = root;
  c.N = cfg.N;
  c.nP = s.nP;
  c.nodes = 0;
  c.scenario = nullptr;
  c.rootOpts = {cfg.M, cfg.spotsPerType, 4, true};
  c.oppOpts = {cfg.oppM, 2, 3, true};
  vector<Scenario> scenarios;
  if (!cfg.nominal) {
    Rng rng(hashInts({(int)cfg.seed, s.turn, root, 77}));
    int len = 4 * s.nP * (cfg.N + 1);
    for (int k = 0; k < cfg.K; k++) {
      Scenario sc;
      sc.dice.resize(len);
      sc.steal.resize(len);
      for (int i = 0; i < len; i++) {
        int d1 = randInt(rng, 6) + 1;
        int d2 = randInt(rng, 6) + 1;
        sc.dice[i] = (int8_t)(d1 + d2);
        sc.steal[i] = rng.next();
      }
      scenarios.push_back(sc);
    }
  }
  const Params& prm = cfg.params;
  auto plans = generatePlans(s, root, c.rootOpts, [&](const State& st) { return relativeValue(st, root, prm); });
  int bestIndex = 0;
  vector<double> scores;
  for (auto& plan : plans) {
    Val v;
    if (cfg.N == 0 || plan.state.phase == PHASE_OVER)
      v = leafValue(plan.state, c);
    else if (cfg.nominal)
      v = afterTurn(plan.state, c, 1, 0);
    else {
      double w[4] = {0, 0, 0, 0};
      for (auto& sc : scenarios) {
        c.scenario = &sc;
        Val one = afterTurn(plan.state, c, 1, 0);
        for (int i = 0; i < s.nP; i++) w[i] += (1.0 / scenarios.size()) * one.w[i];
      }
      memcpy(v.w, w, sizeof(w));
    }
    scores.push_back(v.w[root]);
  }
  for (int i = 1; i < (int)scores.size(); i++)
    if (scores[i] > scores[bestIndex] + 1e-12) bestIndex = i;
  return {plans[bestIndex].actions, scores[bestIndex], c.nodes, (int)plans.size()};
}

// ------------------------------------------------------------------ policies
enum PolicyType { P_BASELINE = 0, P_MPC = 1 };
struct Policy {
  PolicyType type;
  SolverCfg cfg;
  bool mpcPlacement = false;
  int setupDepth = 2;
  Params setupParams;
  bool teamRobber = false;  // team design: rob the hex costing opponents the most cards, steal from the biggest hand
  // per-game stats
  long moves = 0, nodes = 0;
  double ms = 0;
};

static pair<int, int> policySetup(Policy& pol, const State& s) {
  if (pol.type == P_MPC && pol.mpcPlacement) return chooseSetupMaxn(s, pol.setupParams, pol.setupDepth);
  return chooseSetupPips(s);
}
static void applyBuildList(State& st, int p, const vector<Trade>& trades, int kind, int at, vector<Action>& actions) {
  for (auto& t : trades) {
    doBankTrade(st, p, t.give, t.get, t.rate);
    actions.push_back({0, 0, 0, t.give, t.get});
  }
  doBuild(st, kind, at);
  actions.push_back({1, kind, at, 0, 0});
}
static vector<Action> baselineTurn(const State& s) {
  int p = s.cur;
  State st = s;
  vector<Action> actions;
  for (int step = 0; step < 6; step++) {
    if (st.phase == PHASE_OVER) break;
    int rates[5];
    bankRates(st, p, rates);
    bool chosen = false;
    int kind = 0, at = 0;
    vector<Trade> trades;
    vector<int> cities = legalCitySpots(st, p);
    if (!cities.empty() && fundingTrades(st, p, COST_CITY, rates, trades)) {
      stable_sort(cities.begin(), cities.end(), [&](int a, int b) { return vertexPips(*st.board, b) - vertexPips(*st.board, a) < 0; });
      chosen = true;
      kind = K_CITY;
      at = cities[0];
    }
    vector<int> spots = legalSettlementSpots(st, p);
    if (!chosen && !spots.empty() && fundingTrades(st, p, COST_SETT, rates, trades)) {
      stable_sort(spots.begin(), spots.end(), [&](int a, int b) { return vertexPips(*st.board, b) - vertexPips(*st.board, a) < 0; });
      chosen = true;
      kind = K_SETT;
      at = spots[0];
    }
    if (!chosen && spots.empty() && st.settLeft[p] > 0) {
      vector<int> roads = legalRoadSpots(st, p);
      vector<Trade> rt;
      bool ok = fundingTrades(st, p, COST_ROAD, rates, rt);
      if (!roads.empty() && ok) {
        int bestEdge = -1;
        double bestScore = -1;
        for (int e : roads) {
          State probe = st;
          probe.eOwner[e] = p;
          double score = 0;
          for (int v = 0; v < NV; v++)
            if (isSpotFree(probe, v) && touchesOwnRoad(probe, p, v)) score = max(score, (double)vertexPips(*st.board, v) + 1);
          if (score == 0)
            for (int v : G.edgeVerts[e])
              for (int w : G.vertVerts[v])
                if (isSpotFree(probe, w)) score = max(score, 0.5 * vertexPips(*st.board, w));
          if (score > bestScore) {
            bestScore = score;
            bestEdge = e;
          }
        }
        chosen = true;
        kind = K_ROAD;
        at = bestEdge;
        trades = rt;
      }
    }
    if (!chosen) break;
    applyBuildList(st, p, trades, kind, at, actions);
  }
  return actions;
}
static pair<int, int> baselineRobber(const State& s) {
  int me = s.cur;
  int bestHex = -1;
  double bestScore = -INFINITY;
  for (int h = 0; h < NH; h++) {
    if (h == s.robber || s.board->hexNum[h] == 0) continue;
    double score = 0;
    bool touchesMe = false;
    for (int v : G.hexVerts[h]) {
      int o = s.vOwner[v];
      if (o == me)
        touchesMe = true;
      else if (o >= 0)
        score += PIPS[s.board->hexNum[h]] * s.vLevel[v] * (1 + 0.1 * victoryPoints(s, o));
    }
    if (touchesMe) score -= 100;
    if (score > bestScore) {
      bestScore = score;
      bestHex = h;
    }
  }
  vector<int> victims = robberVictims(s, bestHex, me);
  int victim = -1, bestVp = -1;
  for (int q : victims)
    if (victoryPoints(s, q) > bestVp) {
      bestVp = victoryPoints(s, q);
      victim = q;
    }
  return {bestHex, victim};
}

// ------------------------------------------------------------------ game
struct GameResult {
  int winner, turns;
  int vp[4];
  long moves[4], nodes[4];
  double ms[4];
};

static pair<int, int> teamRobberChoice(const State& s) {
  int me = s.cur;
  int bestHex = -1;
  double bestScore = -INFINITY;
  for (int h = 0; h < NH; h++) {
    if (h == s.robber || s.board->hexNum[h] == 0) continue;
    double score = 0;
    bool touchesMe = false;
    for (int v : G.hexVerts[h]) {
      int o = s.vOwner[v];
      if (o == me)
        touchesMe = true;
      else if (o >= 0)
        score += SUM_PROB[s.board->hexNum[h]] * s.vLevel[v];
    }
    if (touchesMe) score -= 100;
    if (score > bestScore) {
      bestScore = score;
      bestHex = h;
    }
  }
  vector<int> victims = robberVictims(s, bestHex, me);
  int victim = -1;
  double most = -1;
  for (int q : victims)
    if (handTotal(s, q) > most) {
      most = handTotal(s, q);
      victim = q;
    }
  return {bestHex, victim};
}

static GameResult playGame(uint32_t seed, vector<Policy> pols, bool check, bool randomStart = false) {
  Rng boardRng(hashInts({(int)seed, 0}));
  Board board = makeBoardRandom(boardRng);
  int nP = (int)pols.size();
  State s = newState(&board, nP, 10);
  Rng diceRng(hashInts({(int)seed, 1}));
  Rng stealRng(hashInts({(int)seed, 2}));
  Rng setupRng(hashInts({(int)seed, 3}));
  while (s.phase == PHASE_SETUP) {
    if (randomStart) {
      vector<int> spots = legalSetupSettlements(s);
      int v = spots[randInt(setupRng, (int)spots.size())];
      doSetupSettlement(s, v);
      vector<int> roads;
      for (int e : G.vertEdges[v])
        if (s.eOwner[e] == -1) roads.push_back(e);
      doSetupRoad(s, roads[randInt(setupRng, (int)roads.size())]);
      continue;
    }
    auto pick = policySetup(pols[s.cur], s);
    doSetupSettlement(s, pick.first);
    doSetupRoad(s, pick.second);
  }
  if (check) checkInvariants(s);
  while (s.phase != PHASE_OVER) {
    if (s.turn >= 400) {
      s.phase = PHASE_OVER;
      s.winner = -1;
      break;
    }
    int p = s.cur;
    int d1 = randInt(diceRng, 6) + 1;
    int d2 = randInt(diceRng, 6) + 1;
    int sum = d1 + d2;
    s.rolled = true;
    s.lastRoll = sum;
    if (sum != 7)
      produce(s, sum);
    else {
      for (int q = 0; q < nP; q++)
        if (discardCount(s, q) > 0) {
          int cards[5];
          if (pols[q].type == P_MPC && pols[q].teamRobber)
            cheapDiscard(s, q, cards);
          else if (pols[q].type == P_MPC)
            lookaheadDiscard(s, q, pols[q].cfg.params, cards);
          else
            cheapDiscard(s, q, cards);
          doDiscard(s, q, cards);
        }
      pair<int, int> rob = pols[p].teamRobber ? teamRobberChoice(s) : (pols[p].type == P_MPC ? chooseRobberByValue(s, p, pols[p].cfg.params, nullptr) : baselineRobber(s));
      vector<int> victims = robberVictims(s, rob.first, p);
      int victim = victims.empty() ? -1 : rob.second;
      int stolen = -1;
      if (victim >= 0) {
        vector<int> pool;
        for (int r = 0; r < 5; r++)
          for (int c = 0; c < (int)jsRound(s.hand[victim * NUM_RES + r]); c++) pool.push_back(r);
        stolen = pool[randInt(stealRng, (int)pool.size())];
      }
      doRobber(s, rob.first, victim, stolen);
    }
    if (check) checkInvariants(s);
    vector<Action> actions;
    if (pols[p].type == P_MPC) {
      SolverCfg run = pols[p].cfg;
      run.seed = seed;
      auto t0 = chrono::steady_clock::now();
      SolveResult r = solveFixed(s, run);
      double ms = chrono::duration<double, milli>(chrono::steady_clock::now() - t0).count();
      pols[p].moves++;
      pols[p].ms += ms;
      pols[p].nodes += r.nodes;
      actions = r.actions;
    } else
      actions = baselineTurn(s);
    for (auto& a : actions) {
      if (a.type == 0)
        doBankTrade(s, p, a.give, a.get, bankRate(s, p, a.give));
      else
        doBuild(s, a.kind, a.at);
      if (s.phase == PHASE_OVER) break;
    }
    if (check) checkInvariants(s);
    if (s.phase == PHASE_OVER) break;
    doEndTurn(s);
  }
  GameResult g;
  g.winner = s.winner;
  g.turns = s.turn;
  for (int q = 0; q < 4; q++) {
    g.vp[q] = q < nP ? victoryPoints(s, q) : 0;
    g.moves[q] = q < nP ? pols[q].moves : 0;
    g.ms[q] = q < nP ? pols[q].ms : 0;
    g.nodes[q] = q < nP ? pols[q].nodes : 0;
  }
  return g;
}

// ------------------------------------------------------------------ CLI
// Policy spec strings: "base", "greedy", "mpcN" (e.g. mpc3); optional suffixes
// ":place" (max^n setup placement), ":K8" (scenarios), ":B2" (branch depth), ":par" (paranoid), ":nom" (nominal dice)
static Policy parsePolicy(const string& spec) {
  Policy p;
  p.type = P_BASELINE;
  size_t pos = 0;
  vector<string> parts;
  string cur;
  for (char ch : spec) {
    if (ch == ':') {
      parts.push_back(cur);
      cur.clear();
    } else
      cur += ch;
  }
  parts.push_back(cur);
  (void)pos;
  if (parts[0] == "base")
    p.type = P_BASELINE;
  else if (parts[0] == "greedy") {
    p.type = P_MPC;
    p.cfg.N = 0;
  } else if (parts[0].rfind("mpc", 0) == 0) {
    p.type = P_MPC;
    p.cfg.N = atoi(parts[0].c_str() + 3);
  } else {
    fprintf(stderr, "bad policy %s\n", spec.c_str());
    exit(1);
  }
  for (size_t i = 1; i < parts.size(); i++) {
    const string& f = parts[i];
    if (f == "place")
      p.mpcPlacement = true;
    else if (f == "par")
      p.cfg.paranoid = true;
    else if (f == "nom")
      p.cfg.nominal = true;
    else if (f[0] == 'K')
      p.cfg.K = atoi(f.c_str() + 1);
    else if (f[0] == 'B')
      p.cfg.branchDepth = atoi(f.c_str() + 1);
    else if (f[0] == 'M')
      p.cfg.M = atoi(f.c_str() + 1);
    else if (f[0] == 'D')
      p.setupDepth = atoi(f.c_str() + 1);
    else if (f[0] == 'A')
      p.setupParams.alpha = atof(f.c_str() + 1);
    else if (f == "F")
      p.setupParams.flatWeights = true;
    else if (f == "Fm") {
      p.cfg.params.flatWeights = true;
      p.setupParams.flatWeights = true;
    } else if (f == "vp")
      p.cfg.params.vpOnly = true;
    else if (f == "abs")
      p.cfg.params.absolute = true;
    else if (f[0] == 'P')
      p.cfg.spotsPerType = atoi(f.c_str() + 1);
    else if (f == "tr")
      p.teamRobber = true;
    else if (f == "xd")
      p.cfg.expDiscard = true;
    else if (f == "team") {
      p.cfg.nominal = true;
      p.cfg.expDiscard = true;
      p.cfg.params.vpOnly = true;
      p.teamRobber = true;
    } else if (f == "Z") {
      p.setupParams.kappa = 0;
      p.setupParams.eta = 0;
    }
    else if (f[0] == 'S')
      p.setupParams.beta = atof(f.c_str() + 1);
  }
  return p;
}

int main(int argc, char** argv) {
  buildGeometry();
  // usage: catan_sim game <seed> <spec1> <spec2> <spec3> <spec4>   -> one line result
  //        catan_sim bench <agentSpec> <oppSpec> <numSeeds> <seedBase> <threads> [check]
  if (argc < 2) {
    fprintf(stderr, "usage: see source\n");
    return 1;
  }
  string mode = argv[1];
  if (mode == "game") {
    uint32_t seed = (uint32_t)atol(argv[2]);
    vector<Policy> pols;
    for (int i = 3; i < argc; i++) pols.push_back(parsePolicy(argv[i]));
    GameResult g = playGame(seed, pols, true);
    printf("%d %d", g.winner, g.turns);
    for (int q = 0; q < (int)pols.size(); q++) printf(" %d", g.vp[q]);
    printf("\n");
    return 0;
  }
  if (mode == "bench") {
    string agent = argv[2], opp = argv[3];
    int numSeeds = atoi(argv[4]);
    int seedBase = atoi(argv[5]);
    int threads = atoi(argv[6]);
    bool check = false, randomStart = false;
    int nP = 4;
    for (int a = 7; a < argc; a++) {
      string f = argv[a];
      if (f == "check") check = true;
      if (f == "rand") randomStart = true;
      if (f.rfind("np=", 0) == 0) nP = atoi(f.c_str() + 3);
    }
    int total = numSeeds * nP;
    atomic<int> next(0);
    mutex outMutex;
    vector<thread> pool;
    for (int t = 0; t < threads; t++)
      pool.emplace_back([&]() {
        while (true) {
          int i = next.fetch_add(1);
          if (i >= total) break;
          int seedIndex = i / nP, seat = i % nP;
          vector<Policy> pols;
          for (int q = 0; q < nP; q++) pols.push_back(parsePolicy(q == seat ? agent : opp));
          GameResult g = playGame((uint32_t)(seedBase + seedIndex), pols, check, randomStart);
          lock_guard<mutex> lock(outMutex);
          printf("%d %d %d %d %d %ld %.3f %ld\n", seedBase + seedIndex, seat, g.winner, g.turns, g.vp[seat], g.moves[seat], g.ms[seat], g.nodes[seat]);
          fflush(stdout);
        }
      });
    for (auto& th : pool) th.join();
    return 0;
  }
  fprintf(stderr, "unknown mode\n");
  return 1;
}
