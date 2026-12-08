// benchmark.js: play many games and keep score.
//   node benchmark.js          play (safe to stop and restart: it picks up where it left off)
//   node benchmark.js 0 2      play only every 2nd setup, starting at 0 (to use two cores)
// Every game adds one line to games.csv. results.csv is the summary: one row per setup,
// with Blue's win rate and its 95% interval.
//
// Setups are played in rounds: 40 games each, then up to 100, 200 and 400, so rough
// numbers come in early and the intervals shrink. A setup stops once its interval
// is within +-5 points. Blue takes every seat in turn on each board.

const fs = require('fs');
const C = require('./catan.js');

const ROUNDS = [40, 100, 200, 400];
const CLOSE_ENOUGH = 5;   // stop a setup when its 95% interval is within +- this many points

// blue: Blue's settings. model is how Blue predicts the opponents inside its lookahead.
function setup(experiment, players, opponents, blue, trading) {
  return { experiment: experiment, players: players, opponents: opponents, trading: trading !== false,
    N: blue.N, cost: blue.cost || 'position', dice: blue.dice || 'expected', model: blue.model || 'greedy' };
}

const SETUPS = [
  // how far should Blue look ahead?
  setup('lookahead', 4, 'scripted', { N: 0 }),
  setup('lookahead', 4, 'scripted', { N: 1 }),
  setup('lookahead', 4, 'scripted', { N: 2 }),
  setup('lookahead', 4, 'scripted', { N: 3 }),
  setup('lookahead', 4, 'scripted', { N: 4 }),
  setup('lookahead', 4, 'scripted', { N: 5 }),
  // which cost plays best? and: averaged dice rolls instead of the expected-value roll, trading off
  setup('cost', 4, 'scripted', { N: 1, cost: 'points' }),
  setup('cost', 4, 'scripted', { N: 1, cost: 'longestRoad' }),
  setup('cost', 4, 'scripted', { N: 1, cost: 'justWin' }),
  setup('cost', 4, 'scripted', { N: 1, dice: 'sampled' }),
  setup('cost', 4, 'scripted', { N: 1 }, false),
  // Blue's model of the opponents (rows) against the real opponents (columns)
  setup('model', 4, 'scripted', { N: 1, model: 'scripted' }),
  setup('model', 4, 'scripted', { N: 1, model: 'greedy' }),
  setup('model', 4, 'scripted', { N: 1, model: 'mpc' }),
  setup('model', 4, 'greedy', { N: 1, model: 'scripted' }),
  setup('model', 4, 'greedy', { N: 1, model: 'greedy' }),
  setup('model', 4, 'greedy', { N: 1, model: 'mpc' }),
  setup('model', 4, 'mpc', { N: 1, model: 'scripted' }),
  setup('model', 4, 'mpc', { N: 1, model: 'greedy' }),
  setup('model', 4, 'mpc', { N: 1, model: 'mpc' }),
  // one against one
  setup('duel', 2, 'scripted', { N: 1 }),
  setup('duel', 2, 'scripted', { N: 2 }),
  setup('duel', 2, 'greedy', { N: 1 })
];

function keyOf(s) {
  return [s.experiment, s.N, s.cost, s.dice, s.model, s.trading ? 'on' : 'off', s.opponents, s.players].join(',');
}

function opponent(kind) {
  return kind === 'scripted' ? C.scriptedPlayer() : C.mpcPlayer({ N: kind === 'greedy' ? 0 : 1 });
}

// Game number g of a setup: board 1000 + g / players, Blue in seat g % players.
function playGame(s, g) {
  const seat = g % s.players;
  const players = [];
  for (let p = 0; p < s.players; p++) {
    players.push(p === seat ? C.mpcPlayer({ N: s.N, cost: s.cost, dice: s.dice, model: s.model }) : opponent(s.opponents));
  }
  const game = C.newGame({ seed: 1000 + Math.floor(g / s.players), players: players, trading: s.trading });
  let moves = 0;
  let ms = 0;
  while (game.x.phase !== 'over') {
    const bluesTurn = game.x.phase === 'main' && game.x.cur === seat;
    const start = Date.now();
    C.step(game);
    if (bluesTurn) {
      moves += 1;
      ms += Date.now() - start;
    }
  }
  const won = game.x.winner === seat ? 1 : 0;
  fs.appendFileSync('games.csv', [keyOf(s), g, won, C.victoryPoints(game.x, seat), game.x.turn, moves, Math.round(ms)].join(',') + '\n');
}

// Read games.csv and total it up per setup.
function totals() {
  const sums = {};
  if (fs.existsSync('games.csv')) {
    for (const line of fs.readFileSync('games.csv', 'utf8').split('\n')) {
      const f = line.split(',');
      if (f.length < 14) {
        continue;
      }
      const key = f.slice(0, 8).join(',');
      const t = sums[key] || (sums[key] = { games: 0, wins: 0, moves: 0, ms: 0 });
      t.games += 1;
      t.wins += Number(f[9]);
      t.moves += Number(f[12]);
      t.ms += Number(f[13]);
    }
  }
  return sums;
}

// 95% interval for a win rate (Wilson), in percent.
function interval(wins, games) {
  const z = 1.96;
  const rate = wins / games;
  const mid = (rate + z * z / (2 * games)) / (1 + z * z / games);
  const half = z * Math.sqrt(rate * (1 - rate) / games + z * z / (4 * games * games)) / (1 + z * z / games);
  return { low: 100 * (mid - half), high: 100 * (mid + half), half: 100 * half };
}

function writeResults() {
  const sums = totals();
  const lines = ['experiment,lookahead,cost,dice,model,trading,opponents,players,games,wins,win_percent,low_95,high_95,ms_per_move'];
  for (const s of SETUPS) {
    const t = sums[keyOf(s)];
    if (t) {
      const ci = interval(t.wins, t.games);
      lines.push([keyOf(s), t.games, t.wins, (100 * t.wins / t.games).toFixed(1), ci.low.toFixed(1), ci.high.toFixed(1), (t.ms / t.moves).toFixed(1)].join(','));
    }
  }
  fs.writeFileSync('results.csv', lines.join('\n') + '\n');
}

const first = Number(process.argv[2] || 0);
const every = Number(process.argv[3] || 1);
for (const target of ROUNDS) {
  for (let i = first; i < SETUPS.length; i += every) {
    const s = SETUPS[i];
    const t = totals()[keyOf(s)] || { games: 0, wins: 0 };
    if (t.games >= 40 && interval(t.wins, t.games).half <= CLOSE_ENOUGH) {
      continue;
    }
    for (let g = t.games; g < target; g++) {
      playGame(s, g);
    }
    writeResults();
    console.log('round ' + target + ': ' + keyOf(s));
  }
}
