// watch.js: watch Blue (the MPC) play three opponents.

const NAMES = ['Blue', 'Orange', 'Purple', 'Gray'];
let game = null;
let settings = null;
let playing = false;
let lastStepAt = 0;
let stepIsDue = false;
let stepAskedAt = 0;

function setup() {
  createCanvas(windowWidth, windowHeight);
  document.getElementById('stepButton').addEventListener('click', function () {
    setPlaying(false);
    askForStep();
  });
  document.getElementById('playButton').addEventListener('click', function () {
    setPlaying(!playing);
  });
  document.getElementById('newBoardButton').addEventListener('click', function () {
    pickRandomSeed();
    startGame();
  });
  document.getElementById('saveButton').addEventListener('click', function () {
    saveLog(game, NAMES, 'watch; ' + settingsText(settings), 'catan_watch_seed' + game.seed + '.csv');
  });
  for (const id of ['lookaheadSelect', 'costSelect', 'opponentSelect', 'seedInput', 'tradingToggle']) {
    document.getElementById(id).addEventListener('change', startGame);
  }
  startGame();
}

function askForStep() {
  stepIsDue = true;
  stepAskedAt = frameCount;
}

function setPlaying(on) {
  playing = on;
  document.getElementById('playButton').textContent = on ? 'Pause' : 'Play';
}

function startGame() {
  settings = readSettings();
  const players = [Catan.mpcPlayer({ N: settings.N, cost: settings.cost })];
  for (let p = 1; p < 4; p++) {
    if (settings.opponents === 'scripted') {
      players.push(Catan.scriptedPlayer());
    } else {
      players.push(Catan.mpcPlayer({ N: settings.opponents === 'greedy' ? 0 : 1 }));
    }
  }
  const firstPlayer = Catan.hashInts(settings.seed, 9) % 4;   // who starts changes with the seed
  game = Catan.newGame({ seed: settings.seed, players: players, firstPlayer: firstPlayer, trading: settings.trading });
  setPlaying(false);
  stepIsDue = false;
}

function draw() {
  background(255);
  layoutPage();
  const x = game.x;
  drawBoard(x);

  let y = view.panelTop;
  let header = 'Turn ' + x.turn + ' · ' + NAMES[x.cur] + ' to move';
  if (x.phase === 'opening') {
    header = 'Opening ' + (x.openingStep + 1) + ' of 8 · ' + NAMES[x.cur] + ' to place';
  } else if (x.phase === 'over') {
    header = x.winner >= 0 ? NAMES[x.winner] + ' wins' : 'No winner';
  }
  const recent = game.log.slice(-8).reverse().map(function (entry) { return NAMES[entry.player] + ': ' + entry.text; });
  y = panelText(header, y, { bold: true, size: 18, hover: ['Recent moves'].concat(recent.length > 0 ? recent : ['Press Step Turn or Play.']) }) + 8;
  y = drawPlayers(x, NAMES, y);

  // Blue's last move, with the reason on hover
  const bluesMoves = game.log.filter(function (entry) { return entry.player === 0 && (entry.kind === 'plan' || entry.kind === 'opening'); });
  y = panelText("Blue's last move", y, { bold: true, color: '#025373', hover: ['How Blue decides',
    'Each turn Blue lists its possible plans, plays each one forward ' + settings.N + ' round(s) over 8 random dice sequences (the same 8 for every plan, then averaged), assuming every opponent makes its own best move, and picks the plan with the lowest expected cost.',
    'Cost = the best rival\'s value minus Blue\'s own value.', 'Then it does the same again next turn.'] });
  if (bluesMoves.length === 0) {
    y = panelText('None yet.', y);
  } else {
    const move = bluesMoves[bluesMoves.length - 1];
    const top = y;
    const lines = ['Why'];
    if (move.kind === 'opening') {
      lines.push('Opening picks go for the most pips, a mix of resources and ports, checking which spots rivals will take first.');
    } else {
      lines.push(move.why);
      lines.push('Plans compared (expected cost, lower is better):');
      for (const option of move.options.slice().sort(function (a, b) { return a.J - b.J; }).slice(0, 5)) {
        lines.push(option.J.toFixed(2) + '  ' + option.text);
      }
    }
    y = panelText(move.text, y, { hover: lines });
    if (mouseX >= view.panelLeft && mouseX <= view.panelLeft + view.panelWidth && mouseY >= top && mouseY <= y) {
      ringActions(move.actions);
    }
  }
  panelText(view.narrow ? 'Tap anything for details.' : 'Hover over anything for details.', y + 12, { size: 15, color: '#5a626c' });

  // advance the game; a step waits one frame so the "thinking" box shows first
  if (stepIsDue) {
    if (x.cur === 0 && x.phase === 'main' && settings.N >= 2) {
      drawThinking('Blue is thinking...');
    }
    if (frameCount > stepAskedAt) {
      Catan.step(game);
      stepIsDue = false;
      lastStepAt = frameCount;
      if (game.x.phase === 'over') {
        setPlaying(false);
      }
    }
  } else if (playing && frameCount > lastStepAt + 30) {
    askForStep();
  }
  drawTooltip(x, NAMES);
}
