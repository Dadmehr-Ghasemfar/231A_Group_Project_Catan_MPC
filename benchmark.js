// benchmark.js: play many games and write one row per setup to results.csv.
//   node benchmark.js              run everything (takes a while)
//   node benchmark.js lookahead    run one experiment: lookahead, cost, opponents or duel
// Blue (the MPC) takes every seat in turn on each board, so going first or last evens out.

const fs = require('fs');
const C = require('./catan.js');

function opponent(kind) {
  if (kind === 'scripted') {
    return C.scriptedPlayer();
  }
  return C.mpcPlayer({ N: kind === 'greedy' ? 0 : 1 });
}

function run(experiment, blue, opponents, numPlayers, games, trading) {
  let wins = 0;
  let moves = 0;
  let ms = 0;
  for (let g = 0; g < games; g++) {
    const seat = g % numPlayers;
    const players = [];
    for (let p = 0; p < numPlayers; p++) {
      players.push(p === seat ? C.mpcPlayer(blue) : opponent(opponents));
    }
    const game = C.newGame({ seed: 1000 + Math.floor(g / numPlayers), players: players, trading: trading !== false });
    while (game.x.phase !== 'over') {
      const bluesTurn = game.x.phase === 'main' && game.x.cur === seat;
      const start = Date.now();
      C.step(game);
      if (bluesTurn) {
        moves += 1;
        ms += Date.now() - start;
      }
    }
    if (game.x.winner === seat) {
      wins += 1;
    }
  }
  // 95% interval for a win rate (Wilson)
  const rate = wins / games;
  const z = 1.96;
  const mid = (rate + z * z / (2 * games)) / (1 + z * z / games);
  const half = z * Math.sqrt(rate * (1 - rate) / games + z * z / (4 * games * games)) / (1 + z * z / games);
  const row = [experiment, blue.N, blue.cost || 'position', blue.dice || 'sampled', trading === false ? 'off' : 'on', opponents, numPlayers, games, wins,
    (100 * rate).toFixed(1), (100 * (mid - half)).toFixed(1), (100 * (mid + half)).toFixed(1), (ms / moves).toFixed(1)];
  fs.appendFileSync('results.csv', row.join(',') + '\n');
  console.log(row.join(','));
}

const experiments = {
  // how far should Blue look ahead?
  lookahead: function () {
    for (const N of [0, 1, 2, 3, 4, 5]) {
      run('lookahead', { N: N }, 'scripted', 4, N <= 2 ? 200 : 80);
    }
  },
  // which cost function plays best? (and sampled dice vs the expected roll)
  cost: function () {
    for (const cost of ['points', 'position', 'longestRoad', 'justWin']) {
      run('cost', { N: 1, cost: cost }, 'scripted', 4, 200);
    }
    run('cost', { N: 1, dice: 'expected' }, 'scripted', 4, 200);
    run('cost', { N: 1 }, 'scripted', 4, 200, false);   // same, with player trading switched off
  },
  // does it hold up against smarter opponents?
  opponents: function () {
    run('opponents', { N: 1 }, 'greedy', 4, 120);
    run('opponents', { N: 1 }, 'mpc', 4, 120);
    run('opponents', { N: 2 }, 'mpc', 4, 80);
  },
  // one against one
  duel: function () {
    run('duel', { N: 1 }, 'scripted', 2, 200);
    run('duel', { N: 2 }, 'scripted', 2, 200);
    run('duel', { N: 1 }, 'greedy', 2, 200);
  }
};

if (!fs.existsSync('results.csv')) {
  fs.writeFileSync('results.csv', 'experiment,lookahead,cost,dice,trading,opponents,players,games,wins,win_percent,low_95,high_95,ms_per_move\n');
}
const chosen = process.argv[2] ? [process.argv[2]] : Object.keys(experiments);
for (const name of chosen) {
  experiments[name]();
}
