// play.js: you (Blue) play one-on-one against the MPC (Orange).
// When the game ends, press Save Game and email the file to the team.

const NAMES = ['You', 'Orange'];
const TEAM_EMAIL = 'dadmehr_ghasemfar@berkeley.edu';
let game = null;
let settings = null;
let waitingFor = '';        // what you need to do: 'settlement', 'road', 'robber', 'build' or '' (Orange's turn)
let openingCorner = -1;     // the corner you picked in the opening, while you choose its road
let message = '';
let orangeMovesAt = 0;

function setup() {
  createCanvas(windowWidth, windowHeight);
  for (const id of ['giveSelect', 'getSelect']) {
    for (let r = 0; r < 5; r++) {
      document.getElementById(id).add(new Option(Catan.RESOURCES[r], r));
    }
  }
  document.getElementById('getSelect').value = 1;
  document.getElementById('endTurnButton').addEventListener('click', endMyTurn);
  document.getElementById('bankButton').addEventListener('click', tradeWithBank);
  document.getElementById('offerButton').addEventListener('click', offerToOrange);
  document.getElementById('newBoardButton').addEventListener('click', function () {
    pickRandomSeed();
    startGame();
  });
  document.getElementById('saveButton').addEventListener('click', function () {
    saveLog(game, NAMES, 'human vs MPC; ' + settingsText(settings), 'catan_play_seed' + game.seed + '.csv');
  });
  for (const id of ['lookaheadSelect', 'costSelect', 'seedInput']) {
    document.getElementById(id).addEventListener('change', startGame);
  }
  startGame();
}

function startGame() {
  settings = readSettings();
  settings.opponents = 'you';
  const you = {
    name: 'You',
    // Orange offers you a trade: you get one card and give one
    acceptsTrade: function (x, p, gets, gives) {
      return window.confirm('Orange offers 1 ' + Catan.RESOURCES[gets] + ' for 1 of your ' + Catan.RESOURCES[gives] + '. Accept?');
    }
  };
  const orange = Catan.mpcPlayer({ N: settings.N, cost: settings.cost });
  game = Catan.newGame({ seed: settings.seed, players: [you, orange], firstPlayer: Catan.hashInts(settings.seed, 9) % 2 });
  message = '';
  nextThing();
}

// Work out what happens next: your move, or Orange's.
function nextThing() {
  const x = game.x;
  openingCorner = -1;
  if (x.phase === 'over') {
    waitingFor = '';
  } else if (x.cur !== 0) {
    waitingFor = '';
    orangeMovesAt = frameCount + 30;
  } else if (x.phase === 'opening') {
    waitingFor = 'settlement';
  } else {
    // your turn starts: roll. On a 7, discards are made for you (your most spare cards).
    const sum = Catan.roll(game);
    message = 'You rolled ' + sum + '.';
    waitingFor = 'build';
    if (sum === 7) {
      for (let p = 0; p < 2; p++) {
        if (Catan.discardCount(x, p) > 0) {
          Catan.discardCards(game, p, Catan.chooseDiscard(x, p));
        }
      }
      waitingFor = 'robber';
    }
  }
}

function endMyTurn() {
  if (waitingFor !== 'build') {
    return;
  }
  Catan.endTurn(game.x);
  message = '';
  nextThing();
}

function tradeWithBank() {
  const x = game.x;
  const give = parseInt(document.getElementById('giveSelect').value, 10);
  const get = parseInt(document.getElementById('getSelect').value, 10);
  const rate = Catan.tradeRate(x, 0, give);
  if (waitingFor !== 'build' || give === get) {
    return;
  }
  if (x.hand[give] < rate || x.bank[get] < 1) {
    message = 'You need ' + rate + ' ' + Catan.RESOURCES[give] + ' for that.';
    return;
  }
  Catan.bankTrade(x, 0, give, get);
  Catan.log(game, 0, 'bank', 'Traded ' + rate + ' ' + Catan.RESOURCES[give] + ' to the bank for 1 ' + Catan.RESOURCES[get]);
  message = '';
}

function offerToOrange() {
  const x = game.x;
  const give = parseInt(document.getElementById('giveSelect').value, 10);
  const get = parseInt(document.getElementById('getSelect').value, 10);
  if (waitingFor !== 'build' || give === get || x.hand[give] < 1) {
    return;
  }
  // Orange gets `give` and gives `get`; it agrees only if that lowers its own cost
  if (x.hand[5 + get] >= 1 && game.players[1].acceptsTrade(x, 1, give, get, game)) {
    Catan.playerTrade(x, 0, 1, give, get);
    Catan.log(game, 0, 'trade', 'Traded 1 ' + Catan.RESOURCES[give] + ' for 1 ' + Catan.RESOURCES[get] + ' with Orange');
    message = 'Orange accepted.';
  } else {
    Catan.log(game, 0, 'offer', 'Offered 1 ' + Catan.RESOURCES[give] + ' for 1 ' + Catan.RESOURCES[get] + '; Orange declined');
    message = 'Orange declined.';
  }
}

// Everything you can click right now: [{kind, at}], kind is 'settlement', 'city', 'road' or 'robber'.
function clickTargets() {
  const x = game.x;
  const targets = [];
  if (waitingFor === 'settlement') {
    for (const v of Catan.openingSpots(x)) {
      targets.push({ kind: 'settlement', at: v });
    }
  } else if (waitingFor === 'road') {
    for (const e of GEO.vertEdges[openingCorner]) {
      targets.push({ kind: 'road', at: e });
    }
  } else if (waitingFor === 'robber') {
    for (let h = 0; h < GEO.numHexes; h++) {
      if (h !== x.robber) {
        targets.push({ kind: 'robber', at: h });
      }
    }
  } else if (waitingFor === 'build') {
    for (const kind of ['city', 'settlement', 'road']) {
      if (Catan.canAfford(x, 0, Catan.COST[kind])) {
        for (const at of Catan.legalSpots(x, 0, kind)) {
          targets.push({ kind: kind, at: at });
        }
      }
    }
  }
  return targets;
}

function targetPoint(target) {
  if (target.kind === 'road') {
    return edgeMiddle(target.at);
  }
  return target.kind === 'robber' ? GEO.hexCenter[target.at] : GEO.vertexPos[target.at];
}

function mousePressed() {
  if (game === null || view === null || mouseY > view.bottom) {
    return;
  }
  const x = game.x;
  for (const target of clickTargets()) {
    const point = targetPoint(target);
    if (dist(mouseX, mouseY, screenX(point), screenY(point)) > view.scale * (target.kind === 'robber' ? 0.6 : 0.3)) {
      continue;
    }
    if (waitingFor === 'settlement') {
      openingCorner = target.at;
      waitingFor = 'road';
    } else if (waitingFor === 'road') {
      Catan.log(game, 0, 'opening', 'Settlement on ' + Catan.spotName(x.board, openingCorner));
      Catan.placeOpening(x, openingCorner, target.at);
      nextThing();
    } else if (waitingFor === 'robber') {
      const victims = Catan.robberVictims(x, target.at, 0);
      Catan.robber(game, target.at, victims.length > 0 ? victims[0] : -1);
      waitingFor = 'build';
    } else {
      Catan.build(x, target.kind, target.at);
      const where = target.kind === 'road' ? Catan.roadName(x.board, target.at) : target.kind + ' on ' + Catan.spotName(x.board, target.at);
      Catan.log(game, 0, 'build', 'Built ' + where);
      if (x.phase === 'over') {
        nextThing();
      }
    }
    return;
  }
}

function draw() {
  background(255);
  layoutPage();
  const x = game.x;
  drawBoard(x);

  // what you can click: small gold marks
  for (const target of clickTargets()) {
    const point = targetPoint(target);
    noFill();
    stroke(GOLD);
    strokeWeight(3);
    if (target.kind === 'city') {
      rect(screenX(point) - view.scale * 0.28, screenY(point) - view.scale * 0.28, view.scale * 0.56, view.scale * 0.56, 3);
    } else {
      circle(screenX(point), screenY(point), view.scale * (target.kind === 'road' ? 0.28 : 0.42));
    }
  }
  if (openingCorner >= 0) {
    ringActions([{ type: 'build', kind: 'settlement', at: openingCorner }]);
  }
  noStroke();

  let y = view.panelTop;
  const todo = {
    settlement: 'Click a corner to place your settlement.',
    road: 'Now click a side next to it for your road.',
    robber: 'You rolled a 7. Click a hex to move the robber.',
    build: message + ' Click a gold mark to build, trade, or End Turn.',
    '': 'Orange is playing...'
  };
  let header = todo[waitingFor];
  if (x.phase === 'over') {
    header = x.winner === 0 ? 'You win!' : 'Orange wins.';
  }
  y = panelText(header, y, { bold: true, size: 18 }) + 8;
  y = drawPlayers(x, NAMES, y, 0);
  y = panelText('Your cards: ' + handText(x, 0), y, { hover: ['What things cost', 'Road: 1 wood, 1 brick', 'Settlement: 1 wood, 1 brick, 1 sheep, 1 wheat', 'City: 2 wheat, 3 ore',
    'Bank trades are 4 for 1, or better at your ports. On a 7 with more than 7 cards, half are discarded for you.'] }) + 6;

  const orangeMoves = game.log.filter(function (entry) { return entry.player === 1 && (entry.kind === 'plan' || entry.kind === 'opening'); });
  if (orangeMoves.length > 0) {
    const move = orangeMoves[orangeMoves.length - 1];
    y = panelText("Orange's last move", y, { bold: true, color: PLAYER_COLORS[1] });
    y = panelText(move.text, y, { hover: ['Why', move.why || 'Opening picks go for the most pips, a mix of resources and ports.'] }) + 6;
  }
  if (x.phase === 'over') {
    y = panelText('Thanks for playing! Press Save Game and email the file to ' + TEAM_EMAIL, y, { bold: true, color: '#025373' });
  } else {
    panelText('First to 10 points. Hover over anything for details. When you finish, Save Game and email it to ' + TEAM_EMAIL, y + 6, { size: 14, color: '#5a626c' });
  }

  // Orange's turn: wait a moment, show it thinking, then let it move
  if (x.phase !== 'over' && x.cur === 1) {
    if (settings.N >= 2 && x.phase === 'main') {
      drawThinking('Orange is thinking...');
    }
    if (frameCount > orangeMovesAt) {
      Catan.step(game);
      nextThing();
    }
  }
  drawTooltip(x, NAMES);
}
