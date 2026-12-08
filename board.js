// board.js: the drawing code shared by watch.html and play.html (p5.js).

const PLAYER_COLORS = ['#025373', '#d9731f', '#7a4bc2', '#3a3f47'];
const HEX_COLORS = ['#3f7a3a', '#b4532f', '#a6cf6a', '#e9c64b', '#8e939c', '#e6d7ae'];
const GOLD = '#f2d785';
const GEO = Catan.GEO;

let view = null;      // where the board and the side panel sit on screen
let hovers = [];      // panel areas with hover text: {left, top, width, height, lines}

// ---- layout: board on the left, panel on the right (stacked on a phone)

function layoutPage() {
  const top = document.getElementById('mainTitle').getBoundingClientRect().bottom + 8;
  const bottom = document.querySelector('.bottom-controls').getBoundingClientRect().top - 8;
  const narrow = width < 820;
  let boardWidth = Math.min(width * 0.6, (bottom - top) * 1.08);
  let boardHeight = bottom - top;
  let boardLeft = Math.max(10, width / 2 - boardWidth - 20);
  view = { narrow: narrow, bottom: bottom, panelLeft: boardLeft + boardWidth + 30, panelTop: top + 20 };
  view.panelWidth = Math.min(340, width - view.panelLeft - 14);
  if (narrow) {
    boardLeft = 10;
    boardWidth = width - 20;
    boardHeight = Math.min(boardWidth * 0.92, (bottom - top) * 0.6);
    view.panelLeft = 14;
    view.panelTop = top + boardHeight + 6;
    view.panelWidth = width - 28;
  }
  view.scale = Math.min(boardWidth / 10.4, boardHeight / 9.8);
  view.cx = boardLeft + boardWidth / 2;
  view.cy = top + boardHeight / 2;
  view.textSize = 16;
  view.line = 22;
  hovers = [];
}

function screenX(point) {
  return view.cx + point[0] * view.scale;
}

function screenY(point) {
  return view.cy + point[1] * view.scale;
}

function edgeMiddle(e) {
  const a = GEO.vertexPos[GEO.edgeVerts[e][0]];
  const b = GEO.vertexPos[GEO.edgeVerts[e][1]];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

// ---- the board

function drawBoard(x) {
  const s = view.scale;
  noStroke();
  fill('#d6e6f2');
  ellipse(view.cx, view.cy, s * 10.2, s * 9.6);
  for (let h = 0; h < GEO.numHexes; h++) {
    fill(HEX_COLORS[x.board.hexRes[h]]);
    stroke('#f7f4ea');
    strokeWeight(Math.max(1.5, s * 0.06));
    beginShape();
    for (const v of GEO.hexVerts[h]) {
      vertex(screenX(GEO.vertexPos[v]), screenY(GEO.vertexPos[v]));
    }
    endShape(CLOSE);
    const number = x.board.hexNum[h];
    if (number > 0) {
      noStroke();
      fill('#fbf7ec');
      circle(screenX(GEO.hexCenter[h]), screenY(GEO.hexCenter[h]), s * 0.58);
      fill(number === 6 || number === 8 ? '#b3261e' : '#20242b');
      textAlign(CENTER, CENTER);
      textStyle(BOLD);
      textSize(Math.max(9, s * 0.27));
      text(String(number), screenX(GEO.hexCenter[h]), screenY(GEO.hexCenter[h]));
    }
  }
  for (const port of x.board.ports) {
    const spot = portSpot(port);
    stroke('#8a94a0');
    strokeWeight(1.2);
    for (const v of GEO.edgeVerts[port.edge]) {
      line(screenX(GEO.vertexPos[v]), screenY(GEO.vertexPos[v]), screenX(spot), screenY(spot));
    }
    fill(port.type === Catan.PORT_ANY ? '#ffffff' : HEX_COLORS[port.type]);
    circle(screenX(spot), screenY(spot), s * 0.36);
  }
  for (let e = 0; e < GEO.numEdges; e++) {
    if (x.road[e] < 0) {
      continue;
    }
    const a = GEO.vertexPos[GEO.edgeVerts[e][0]];
    const b = GEO.vertexPos[GEO.edgeVerts[e][1]];
    const x1 = view.cx + (a[0] * 0.88 + b[0] * 0.12) * s;
    const y1 = view.cy + (a[1] * 0.88 + b[1] * 0.12) * s;
    const x2 = view.cx + (b[0] * 0.88 + a[0] * 0.12) * s;
    const y2 = view.cy + (b[1] * 0.88 + a[1] * 0.12) * s;
    stroke('#ffffff');
    strokeWeight(s * 0.2);
    line(x1, y1, x2, y2);
    stroke(PLAYER_COLORS[x.road[e]]);
    strokeWeight(s * 0.12);
    line(x1, y1, x2, y2);
  }
  for (let v = 0; v < GEO.numVerts; v++) {
    if (x.owner[v] < 0) {
      continue;
    }
    const bx = screenX(GEO.vertexPos[v]);
    const by = screenY(GEO.vertexPos[v]);
    stroke('#ffffff');
    strokeWeight(Math.max(1.2, s * 0.04));
    fill(PLAYER_COLORS[x.owner[v]]);
    if (x.level[v] === 2) {
      rect(bx - s * 0.21, by - s * 0.21, s * 0.42, s * 0.42, 2);
    } else {
      triangle(bx - s * 0.16, by + s * 0.14, bx + s * 0.16, by + s * 0.14, bx, by - s * 0.17);
    }
  }
  stroke('#ffffff');
  strokeWeight(1.5);
  fill('#1f232a');
  circle(screenX(GEO.hexCenter[x.robber]) + 0.38 * s, screenY(GEO.hexCenter[x.robber]) - 0.32 * s, s * 0.3);
  noStroke();
  textStyle(NORMAL);
}

function portSpot(port) {
  const middle = edgeMiddle(port.edge);
  const length = Math.hypot(middle[0], middle[1]);
  return [middle[0] * (1 + 0.5 / length), middle[1] * (1 + 0.5 / length)];
}

// gold rings around what a plan built (actions from the game log)
function ringActions(actions) {
  noFill();
  stroke(GOLD);
  strokeWeight(Math.max(3, view.scale * 0.12));
  for (const a of actions) {
    if (a.type === 'build') {
      const point = a.kind === 'road' ? edgeMiddle(a.at) : GEO.vertexPos[a.at];
      circle(screenX(point), screenY(point), view.scale * 0.75);
    }
  }
  noStroke();
}

// ---- what is under the mouse

function cornerUnderMouse() {
  for (let v = 0; v < GEO.numVerts; v++) {
    if (dist(mouseX, mouseY, screenX(GEO.vertexPos[v]), screenY(GEO.vertexPos[v])) < view.scale * 0.3) {
      return v;
    }
  }
  return -1;
}

function edgeUnderMouse() {
  for (let e = 0; e < GEO.numEdges; e++) {
    const middle = edgeMiddle(e);
    if (dist(mouseX, mouseY, screenX(middle), screenY(middle)) < view.scale * 0.3) {
      return e;
    }
  }
  return -1;
}

function hexUnderMouse() {
  for (let h = 0; h < GEO.numHexes; h++) {
    if (dist(mouseX, mouseY, screenX(GEO.hexCenter[h]), screenY(GEO.hexCenter[h])) < view.scale * 0.8) {
      return h;
    }
  }
  return -1;
}

// ---- the side panel

// Draws wrapped text in the panel and returns the y below it.
function panelText(words, y, options) {
  const o = options || {};
  textAlign(LEFT, TOP);
  textSize(o.size || view.textSize);
  textStyle(o.bold ? BOLD : NORMAL);
  fill(o.color || '#15181d');
  const lines = wrapText(words, view.panelWidth);
  for (let i = 0; i < lines.length; i++) {
    text(lines[i], view.panelLeft, y + i * view.line);
  }
  if (o.hover) {
    hovers.push({ left: view.panelLeft, top: y, width: view.panelWidth, height: lines.length * view.line, lines: o.hover });
  }
  textStyle(NORMAL);
  return y + lines.length * view.line;
}

function wrapText(words, maxWidth) {
  const lines = [];
  let current = '';
  for (const word of String(words).split(' ')) {
    const longer = current === '' ? word : current + ' ' + word;
    if (current !== '' && textWidth(longer) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = longer;
    }
  }
  lines.push(current);
  return lines;
}

// One row per player: colour bar, name, points. Hover shows cards and roads.
function drawPlayers(x, names, y, showHandOf) {
  const rowHeight = 36;
  for (let p = 0; p < x.nP; p++) {
    const top = y + p * (rowHeight + 6);
    fill(x.cur === p && x.phase !== 'over' ? '#f2d785' : '#f1f3f5');
    rect(view.panelLeft, top, view.panelWidth, rowHeight, 6);
    fill(PLAYER_COLORS[p]);
    rect(view.panelLeft, top, 6, rowHeight, 3);
    fill('#15181d');
    textSize(view.textSize);
    textStyle(BOLD);
    textAlign(LEFT, CENTER);
    text(names[p], view.panelLeft + 14, top + rowHeight / 2);
    textAlign(RIGHT, CENTER);
    text(Catan.victoryPoints(x, p) + ' VP', view.panelLeft + view.panelWidth - 10, top + rowHeight / 2);
    const lines = [names[p]];
    if (showHandOf === undefined || showHandOf === p) {
      lines.push('Cards: ' + handText(x, p));
    } else {
      lines.push('Cards: ' + Math.round(Catan.cards(x, p)) + ' (hidden)');
    }
    lines.push('Longest road: ' + x.roadLength[p] + (x.longestRoad === p ? ' (holds the +2 VP card)' : ''));
    hovers.push({ left: view.panelLeft, top: top, width: view.panelWidth, height: rowHeight, lines: lines });
  }
  textStyle(NORMAL);
  return y + x.nP * (rowHeight + 6) + 10;
}

function handText(x, p) {
  const parts = [];
  for (let r = 0; r < 5; r++) {
    const count = Math.round(x.hand[p * 5 + r]);
    if (count > 0) {
      parts.push(count + ' ' + Catan.RESOURCES[r]);
    }
  }
  return parts.length > 0 ? parts.join(', ') : 'none';
}

// ---- hover text

function boardHoverLines(x, names) {
  const v = cornerUnderMouse();
  if (v >= 0) {
    const what = x.owner[v] >= 0 ? names[x.owner[v]] + "'s " + (x.level[v] === 2 ? 'city' : 'settlement') : 'Empty corner';
    return [what, 'Touches ' + Catan.spotName(x.board, v), Catan.vertexPips(x.board, v) + ' pips (chances in 36 of paying each roll)'];
  }
  for (const port of x.board.ports) {
    const spot = portSpot(port);
    if (dist(mouseX, mouseY, screenX(spot), screenY(spot)) < view.scale * 0.25) {
      return port.type === Catan.PORT_ANY ? ['3:1 port', 'Trade 3 of one card for any 1.'] : [Catan.RESOURCES[port.type] + ' port', 'Trade 2 ' + Catan.RESOURCES[port.type] + ' for any 1 card.'];
    }
  }
  const h = hexUnderMouse();
  if (h >= 0) {
    if (x.board.hexRes[h] === Catan.DESERT) {
      return ['Desert', 'Produces nothing.'];
    }
    const lines = [Catan.RESOURCES[x.board.hexRes[h]] + ' ' + x.board.hexNum[h], 'Pays on a roll of ' + x.board.hexNum[h] + ': ' + Catan.PIPS[x.board.hexNum[h]] + ' chances in 36.'];
    if (h === x.robber) {
      lines.push('The robber is here: it pays nothing until the robber moves.');
    }
    return lines;
  }
  return null;
}

function drawTooltip(x, names) {
  let lines = null;
  for (const area of hovers) {
    if (mouseX >= area.left && mouseX <= area.left + area.width && mouseY >= area.top && mouseY <= area.top + area.height) {
      lines = area.lines;
    }
  }
  if (lines === null && mouseY < view.bottom) {
    lines = boardHoverLines(x, names);
  }
  if (lines === null) {
    return;
  }
  textSize(14);
  const boxWidth = Math.min(360, width - 20);
  const wrapped = [];
  for (let i = 0; i < lines.length; i++) {
    textStyle(i === 0 ? BOLD : NORMAL);
    for (const part of wrapText(lines[i], boxWidth - 20)) {
      wrapped.push({ text: part, bold: i === 0 });
    }
  }
  const boxHeight = wrapped.length * 19 + 14;
  let left = view.narrow ? (width - boxWidth) / 2 : Math.min(mouseX + 14, width - boxWidth - 6);
  let top = mouseY + 16;
  if (top + boxHeight > height - 6) {
    top = Math.max(6, mouseY - boxHeight - 10);
  }
  fill(255);
  stroke(0);
  strokeWeight(2);
  rect(left, top, boxWidth, boxHeight, 8);
  noStroke();
  fill('#15181d');
  textAlign(LEFT, TOP);
  for (let i = 0; i < wrapped.length; i++) {
    textStyle(wrapped[i].bold ? BOLD : NORMAL);
    text(wrapped[i].text, left + 10, top + 8 + i * 19);
  }
  textStyle(NORMAL);
}

function drawThinking(words) {
  textSize(18);
  textStyle(BOLD);
  const boxWidth = textWidth(words) + 36;
  fill(255);
  stroke(0);
  strokeWeight(3);
  rect(view.cx - boxWidth / 2, view.cy - 24, boxWidth, 48, 12);
  noStroke();
  fill('#025373');
  textAlign(CENTER, CENTER);
  text(words, view.cx, view.cy);
  textStyle(NORMAL);
}

// ---- settings row and saving

function readSettings() {
  const pick = function (id, fallback) {
    const element = document.getElementById(id);
    return element ? element.value : fallback;
  };
  const trading = document.getElementById('tradingToggle');
  return {
    N: parseInt(pick('lookaheadSelect', '1'), 10),
    cost: pick('costSelect', 'position'),
    opponents: pick('opponentSelect', 'scripted'),
    seed: Math.max(1, parseInt(pick('seedInput', '1'), 10) || 1),
    trading: trading ? trading.checked : true
  };
}

function settingsText(s) {
  return 'lookahead ' + s.N + '; cost ' + s.cost + '; opponents ' + s.opponents + '; trading ' + (s.trading ? 'on' : 'off');
}

function saveLog(game, names, text, fileName) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([Catan.logCsv(game, names, text)], { type: 'text/csv' }));
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(link.href);
}

function pickRandomSeed() {
  document.getElementById('seedInput').value = String(1 + Math.floor(Math.random() * 99999));
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
