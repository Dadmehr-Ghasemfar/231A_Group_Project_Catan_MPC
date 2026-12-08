// Runs the experiment suite (Section 8) headless and writes results.json.
// Paired seeds (same boards and dice for every policy compared) and seat rotation
// (each tested policy plays every seat equally often).
//
// Usage: node run_experiments.js [--scale=1] [--only=E2a,E3] [--out=results.json]
const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort } = require('worker_threads');
const C = require('./catan_core.js');

const REPORT_SEED_BASE = 100000;

function makeSeatPolicies(task) {
  const policies = [];
  for (let seat = 0; seat < task.nP; seat++) {
    const spec = task.seats[seat];
    const policy = C.makePolicy(spec);
    if (spec.noPropose) {
      policy.proposeTrades = false;
    }
    policies.push(policy);
  }
  return policies;
}

// ---------- worker: plays one game ----------

function playTask(task) {
  const policies = makeSeatPolicies(task);
  const timing = [];
  for (let seat = 0; seat < policies.length; seat++) {
    timing.push({ moves: 0, ms: 0, effN: 0, nodes: 0 });
    const policy = policies[seat];
    const original = policy.chooseTurn;
    policy.chooseTurn = function (s, game) {
      const start = Date.now();
      const result = original.call(policy, s, game);
      timing[seat].moves += 1;
      timing[seat].ms += Date.now() - start;
      if (result.info) {
        timing[seat].effN += result.info.effectiveN;
        timing[seat].nodes += result.info.nodes;
      }
      return result;
    };
  }
  const game = C.createGame({ seed: task.seed, nP: task.nP, policies: policies, trading: task.trading, checkInvariants: true });
  game.keepPredictions = task.predictions === true;
  game.predictions = [];
  while (game.state.phase !== C.PHASE_OVER) {
    C.stepGame(game);
  }
  const summary = C.summarizeGame(game);
  return {
    seed: task.seed,
    rotation: task.rotation,
    winner: summary.winner,
    turns: summary.turns,
    vp: summary.vp,
    timing: timing,
    trades: summary.tradesExecuted,
    asked: summary.offersAsked,
    accepted: summary.offersAccepted,
    leaderRefusals: summary.refusalsOfLeader,
    predictions: game.predictions
  };
}

if (!isMainThread) {
  parentPort.on('message', function (task) {
    try {
      parentPort.postMessage({ ok: true, result: playTask(task) });
    } catch (err) {
      parentPort.postMessage({ ok: false, error: String(err && err.stack ? err.stack : err) });
    }
  });
  return;
}

// ---------- statistics ----------

function wilson(wins, n) {
  if (n === 0) {
    return [0, 0];
  }
  const z = 1.96;
  const p = wins / n;
  const denom = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / denom;
  const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function meanCI(values) {
  const n = values.length;
  if (n === 0) {
    return { mean: null, ci: [null, null] };
  }
  let sum = 0;
  for (const v of values) {
    sum += v;
  }
  const mean = sum / n;
  let sq = 0;
  for (const v of values) {
    sq += (v - mean) * (v - mean);
  }
  const sd = n > 1 ? Math.sqrt(sq / (n - 1)) : 0;
  const half = 1.96 * sd / Math.sqrt(n);
  return { mean: mean, ci: [mean - half, mean + half] };
}

// ---------- pool ----------

function runPool(tasks, onProgress) {
  const size = Math.max(1, Math.min(os.cpus().length, tasks.length));
  return new Promise(function (resolve, reject) {
    const results = new Array(tasks.length);
    let next = 0;
    let done = 0;
    const workers = [];
    function feed(worker) {
      if (next >= tasks.length) {
        worker.terminate();
        return;
      }
      const index = next;
      next += 1;
      worker.currentIndex = index;
      worker.postMessage(tasks[index]);
    }
    for (let i = 0; i < size; i++) {
      const worker = new Worker(__filename);
      worker.on('message', function (msg) {
        if (!msg.ok) {
          reject(new Error(msg.error));
          return;
        }
        results[worker.currentIndex] = msg.result;
        done += 1;
        if (onProgress) {
          onProgress(done, tasks.length);
        }
        if (done === tasks.length) {
          for (const w of workers) {
            w.terminate();
          }
          resolve(results);
        } else {
          feed(worker);
        }
      });
      worker.on('error', reject);
      workers.push(worker);
      feed(worker);
    }
  });
}

// ---------- experiment definitions ----------

const BASE = { type: 'baseline' };
function mpc(extra) {
  return Object.assign({ type: 'mpc', N: 1, dice: 'scenario', K: 16 }, extra || {});
}

// A "one tested policy vs fixed opponents" configuration with seat rotation.
function oneVsField(id, label, agent, opponent, games, extra) {
  return Object.assign({ id: id, label: label, kind: 'oneVsField', agent: agent, opponent: opponent, games: games, trading: false, nP: 4 }, extra || {});
}

function mirror(id, label, spec, games, extra) {
  return Object.assign({ id: id, label: label, kind: 'mirror', agent: spec, games: games, trading: false, nP: 4 }, extra || {});
}

const EXPERIMENTS = [
  {
    id: 'E2a', title: 'Horizon sweep: one MPC (scenario dice, K=16, max^n) vs three baseline players',
    concept: 'CFTOC + receding horizon; horizon vs compute (headline)',
    configs: [
      oneVsField('N0', 'MPC N=0 (greedy)', mpc({ N: 0 }), BASE, 400, { predictions: true }),
      oneVsField('N1', 'MPC N=1', mpc({ N: 1 }), BASE, 400, { predictions: true }),
      oneVsField('N2', 'MPC N=2', mpc({ N: 2 }), BASE, 120, { predictions: true }),
      oneVsField('N3', 'MPC N=3', mpc({ N: 3 }), BASE, 32, { predictions: true })
    ]
  },
  {
    id: 'E1', title: 'Placement: MPC draft (max^n, depth 2) vs pip-count draft; everyone plays baseline in-game',
    concept: 'Optimization over a finite input set (setup as a max^n game)',
    configs: [
      oneVsField('pips', 'Pip-count placement (control)', { type: 'baseline' }, BASE, 400),
      oneVsField('mpcPlace', 'MPC placement + baseline play', { type: 'baseline', placement: 'mpc' }, BASE, 400)
    ]
  },
  {
    id: 'E3', title: 'Terminal cost ablation: VP only vs V_f (spec) vs V_f + cost-to-go extensions',
    concept: 'Terminal cost as approximate cost-to-go (HW6)',
    configs: [
      oneVsField('vp0', 'VP only, N=0', mpc({ N: 0, params: 'vp' }), BASE, 400),
      oneVsField('spec0', 'V_f spec, N=0', mpc({ N: 0, params: 'spec' }), BASE, 400),
      oneVsField('full0', 'V_f + ext, N=0', mpc({ N: 0, params: 'full' }), BASE, 400),
      oneVsField('vp1', 'VP only, N=1', mpc({ N: 1, K: 8, params: 'vp' }), BASE, 80),
      oneVsField('spec1', 'V_f spec, N=1', mpc({ N: 1, K: 8, params: 'spec' }), BASE, 80),
      oneVsField('full1', 'V_f + ext, N=1', mpc({ N: 1, K: 8, params: 'full' }), BASE, 80)
    ]
  },
  {
    id: 'E4', title: 'Dice model at N=1: certainty-equivalent vs scenario (K=4, 16); exact chance nodes are compared per decision in E4d',
    concept: 'Stochastic MPC: nominal, sample-average, exact expectation',
    configs: [
      oneVsField('nominal', 'Nominal (certainty equivalent)', mpc({ N: 1, dice: 'nominal' }), BASE, 400),
      oneVsField('K4', 'Scenario K=4', mpc({ N: 1, K: 4 }), BASE, 200),
      oneVsField('K16', 'Scenario K=16 (same games as E2a N=1)', mpc({ N: 1, K: 16 }), BASE, 0, { reuse: 'E2a/N1' })
    ]
  },
  {
    id: 'E5', title: 'Opponent model: max^n vs paranoid (robust min-max)',
    concept: 'Robust MPC',
    configs: [
      oneVsField('paranoid', 'Paranoid MPC N=1 vs baselines', mpc({ N: 1, K: 8, oppModel: 'paranoid' }), BASE, 200),
      oneVsField('maxnVsPara', 'max^n MPC N=1 vs 3 paranoid MPC N=1 (K=8)', mpc({ N: 1, K: 8 }), mpc({ N: 1, K: 8, oppModel: 'paranoid' }), 32),
      oneVsField('paraVsMaxn', 'Paranoid MPC N=1 vs 3 max^n MPC N=1 (K=8)', mpc({ N: 1, K: 8, oppModel: 'paranoid' }), mpc({ N: 1, K: 8 }), 32)
    ]
  },
  {
    id: 'E7', title: 'Mirror check: four identical MPC N=1 players (K=8), no trading',
    concept: 'Seat-order bias',
    configs: [
      mirror('mirror', '4x MPC N=1', mpc({ N: 1, K: 8 }), 48)
    ]
  },
  {
    id: 'E6', title: 'Trading: four MPC N=1 players (K=8), trading off vs on; one proposer vs three responders',
    concept: 'Coupled constraints (both sides must gain)',
    configs: [
      mirror('off', 'Trading off', mpc({ N: 1, K: 8 }), 16, { trading: false }),
      mirror('on', 'Trading on', mpc({ N: 1, K: 8 }), 16, { trading: true }),
      oneVsField('bestTrader', 'Only the tested seat proposes; others only respond', mpc({ N: 1, K: 8 }), mpc({ N: 1, K: 8, noPropose: true }), 16, { trading: true })
    ]
  },
  {
    id: 'E2b', title: 'Horizon sweep vs three MPC players at N=1 (K=8)',
    concept: 'Horizon vs compute against perfect-thinker opponents',
    configs: [
      oneVsField('N0', 'MPC N=0 vs 3x MPC N=1', mpc({ N: 0 }), mpc({ N: 1, K: 8 }), 32),
      oneVsField('N1', 'MPC N=1 vs 3x MPC N=1', mpc({ N: 1 }), mpc({ N: 1, K: 8 }), 32),
      oneVsField('N2', 'MPC N=2 vs 3x MPC N=1', mpc({ N: 2 }), mpc({ N: 1, K: 8 }), 32),
      oneVsField('N3', 'MPC N=3 vs 3x MPC N=1', mpc({ N: 3 }), mpc({ N: 1, K: 8 }), 16)
    ]
  }
];

function buildTasks(config, scale) {
  const tasks = [];
  const games = Math.max(4, Math.round(config.games * scale / 4) * 4);
  const seeds = games / 4;
  for (let i = 0; i < seeds; i++) {
    const seed = REPORT_SEED_BASE + i;
    for (let rotation = 0; rotation < 4; rotation++) {
      const seats = [];
      for (let p = 0; p < config.nP; p++) {
        if (config.kind === 'mirror') {
          seats.push(config.agent);
        } else if (p === rotation) {
          seats.push(config.agent);
        } else {
          seats.push(config.opponent);
        }
      }
      tasks.push({ seed: seed, rotation: rotation, seats: seats, nP: config.nP, trading: config.trading, predictions: config.predictions === true });
    }
  }
  return tasks;
}

function summarizeConfig(config, results, seconds) {
  const row = { id: config.id, label: config.label, games: results.length, seconds: seconds };
  if (config.kind === 'mirror') {
    const seatWins = [0, 0, 0, 0];
    let draws = 0;
    let turns = 0;
    let trades = 0;
    let asked = 0;
    let accepted = 0;
    let leaderRefusals = 0;
    for (const r of results) {
      if (r.winner >= 0) {
        seatWins[r.winner] += 1;
      } else {
        draws += 1;
      }
      turns += r.turns;
      trades += r.trades;
      asked += r.asked;
      accepted += r.accepted;
      leaderRefusals += r.leaderRefusals;
    }
    row.seatWinRates = seatWins.map(function (w) { return w / results.length; });
    row.seatCIs = seatWins.map(function (w) { return wilson(w, results.length); });
    row.draws = draws;
    row.meanTurns = turns / results.length;
    row.tradesPerGame = trades / results.length;
    row.offersAskedPerGame = asked / results.length;
    row.acceptShare = asked > 0 ? accepted / asked : null;
    row.leaderRefusalsPerGame = leaderRefusals / results.length;
    let moves = 0;
    let ms = 0;
    for (const r of results) {
      for (const t of r.timing) {
        moves += t.moves;
        ms += t.ms;
      }
    }
    row.msPerMove = moves > 0 ? ms / moves : null;
    return row;
  }
  let wins = 0;
  let draws = 0;
  const turnsToWin = [];
  const agentVP = [];
  let moves = 0;
  let ms = 0;
  let effN = 0;
  let nodes = 0;
  let trades = 0;
  let asked = 0;
  let accepted = 0;
  let leaderRefusals = 0;
  const seatWins = [0, 0, 0, 0];
  const seatGames = [0, 0, 0, 0];
  const predErr = {};
  for (const r of results) {
    const seat = r.rotation;
    seatGames[seat] += 1;
    if (r.winner === seat) {
      wins += 1;
      seatWins[seat] += 1;
      turnsToWin.push(r.turns);
    }
    if (r.winner < 0) {
      draws += 1;
    }
    agentVP.push(r.vp[seat]);
    moves += r.timing[seat].moves;
    ms += r.timing[seat].ms;
    effN += r.timing[seat].effN;
    nodes += r.timing[seat].nodes;
    trades += r.trades;
    asked += r.asked;
    accepted += r.accepted;
    leaderRefusals += r.leaderRefusals;
    for (const pr of r.predictions || []) {
      if (pr.player !== seat) {
        continue;
      }
      for (const lead in pr.errors) {
        if (!predErr[lead]) {
          predErr[lead] = [];
        }
        predErr[lead].push(pr.errors[lead]);
      }
    }
  }
  const n = results.length;
  row.wins = wins;
  row.winRate = wins / n;
  row.ci = wilson(wins, n);
  row.draws = draws;
  row.meanTurnsToWin = meanCI(turnsToWin).mean;
  const vp = meanCI(agentVP);
  row.meanVP = vp.mean;
  row.meanVPci = vp.ci;
  row.msPerMove = moves > 0 ? ms / moves : null;
  row.meanEffectiveN = moves > 0 ? effN / moves : null;
  row.nodesPerMove = moves > 0 ? nodes / moves : null;
  row.seatWinRates = seatWins.map(function (w, i) { return seatGames[i] > 0 ? w / seatGames[i] : null; });
  if (config.trading) {
    row.tradesPerGame = trades / n;
    row.offersAskedPerGame = asked / n;
    row.acceptShare = asked > 0 ? accepted / asked : null;
    row.leaderRefusalsPerGame = leaderRefusals / n;
  }
  const leads = Object.keys(predErr);
  if (leads.length > 0) {
    row.predictionError = {};
    for (const lead of leads) {
      const stats = meanCI(predErr[lead]);
      row.predictionError[lead] = { meanAbsError: stats.mean, ci: stats.ci, samples: predErr[lead].length };
    }
  }
  return row;
}

async function main() {
  const args = {};
  for (const a of process.argv.slice(2)) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) {
      args[m[1]] = m[2];
    }
  }
  const scale = parseFloat(args.scale || '1');
  const only = args.only ? args.only.split(',') : null;
  const outFile = args.out || path.join(__dirname, 'results.json');
  let output = { meta: {}, experiments: {} };
  if (fs.existsSync(outFile)) {
    output = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  }
  output.meta = {
    generated: new Date().toISOString(),
    node: process.version,
    cores: os.cpus().length,
    reportedSeeds: 'game seeds ' + REPORT_SEED_BASE + ' and up (tuning used seeds 1000-3999)',
    pairing: 'every configuration in an experiment uses the same seeds; each seed is played 4 times with the tested policy rotated through seats 1-4',
    defaults: { evaluator: C.EVAL_DEFAULT, solver: { M: C.SOLVER_DEFAULT.M, oppM: C.SOLVER_DEFAULT.oppM, innerDepth: 0, epsilon: C.TRADE_EPSILON } },
    scale: scale
  };
  for (const exp of EXPERIMENTS) {
    if (only && only.indexOf(exp.id) < 0) {
      continue;
    }
    const previous = output.experiments[exp.id];
    const block = { title: exp.title, concept: exp.concept, rows: [] };
    output.experiments[exp.id] = block;
    for (const config of exp.configs) {
      const redo = args.redo ? args.redo.split(',').indexOf(exp.id + '/' + config.id) >= 0 : false;
      const done = args.skipDone && previous && !redo ? previous.rows.find(function (r) { return r.id === config.id && !r.reusedFrom; }) : null;
      if (done) {
        block.rows.push(done);
        console.log(exp.id + ' ' + config.label + ': kept from previous run');
        fs.writeFileSync(outFile, JSON.stringify(output, null, 1));
        continue;
      }
      if (config.reuse) {
        const parts = config.reuse.split('/');
        const source = output.experiments[parts[0]];
        const found = source ? source.rows.find(function (r) { return r.id === parts[1]; }) : null;
        if (found) {
          const copy = Object.assign({}, found, { id: config.id, label: config.label, reusedFrom: config.reuse });
          delete copy.predictionError;
          block.rows.push(copy);
        }
        continue;
      }
      const gamesOverride = args.games && redo ? parseInt(args.games, 10) : 0;
      const tasks = buildTasks(gamesOverride ? Object.assign({}, config, { games: gamesOverride }) : config, scale);
      const start = Date.now();
      process.stdout.write(exp.id + ' ' + config.label + ' (' + tasks.length + ' games) ');
      const results = await runPool(tasks, function (done, total) {
        if (done % Math.max(1, Math.floor(total / 10)) === 0) {
          process.stdout.write('.');
        }
      });
      const seconds = (Date.now() - start) / 1000;
      const row = summarizeConfig(config, results, seconds);
      block.rows.push(row);
      console.log(' ' + seconds.toFixed(0) + ' s  ' + (row.winRate !== undefined ? 'win ' + (100 * row.winRate).toFixed(1) + '%' : 'seats ' + row.seatWinRates.map(function (x) { return (100 * x).toFixed(0) + '%'; }).join(' ')));
      fs.writeFileSync(outFile, JSON.stringify(output, null, 1));
    }
  }
  console.log('wrote ' + outFile);
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
