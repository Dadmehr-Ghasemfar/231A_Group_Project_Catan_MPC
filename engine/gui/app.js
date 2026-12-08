(function () {
'use strict';
const C = window.Catan;
const PLAYER_COLORS = ['#2456C9', '#D9731F', '#7A4BC2', '#2B2F36'];
const PLAYER_NAMES = ['Blue', 'Orange', 'Purple', 'Gray'];
const RES_COLORS = ['#3F7A3A', '#B4532F', '#A6CF6A', '#E9C64B', '#8E939C', '#E6D7AE'];
const CHIP_TEXT = ['#fff', '#fff', '#15181D', '#15181D', '#fff'];
const SCALE = 52;
const SVGNS = 'http://www.w3.org/2000/svg';

function $(id) {
  return document.getElementById(id);
}

function svgEl(tag, attrs, parent) {
  const node = document.createElementNS(SVGNS, tag);
  for (const key in attrs) {
    node.setAttribute(key, attrs[key]);
  }
  if (parent) {
    parent.appendChild(node);
  }
  return node;
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key in attrs) {
      if (key === 'text') {
        node.textContent = attrs[key];
      } else if (key === 'html') {
        node.innerHTML = attrs[key];
      } else if (key === 'style') {
        node.setAttribute('style', attrs[key]);
      } else if (key.startsWith('on')) {
        node.addEventListener(key.slice(2), attrs[key]);
      } else {
        node.setAttribute(key, attrs[key]);
      }
    }
  }
  for (const child of children || []) {
    if (child !== null && child !== undefined) {
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
  }
  return node;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

function fmt(x, digits) {
  if (x === null || x === undefined || Number.isNaN(x)) {
    return '-';
  }
  return x.toFixed(digits === undefined ? 2 : digits);
}

function fmtSigned(x) {
  if (x === null || x === undefined) {
    return '-';
  }
  return (x >= 0 ? '+' : '') + x.toFixed(2);
}

function pct(x) {
  return x === null || x === undefined ? '-' : (100 * x).toFixed(1) + '%';
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// ===================================================================
// settings
// ===================================================================

const SEAT_CHOICES = [
  { value: 'mpc', label: 'MPC (max^n)' },
  { value: 'robust', label: 'Robust MPC (paranoid)' },
  { value: 'greedy', label: 'Greedy (MPC N=0)' },
  { value: 'baseline', label: 'Baseline (scripted)' }
];

const settings = {
  nP: 4,
  vpTarget: 10,
  layout: 'random',
  playSeats: ['human', 'mpc', 'mpc', 'baseline'],
  watchSeats: ['mpc', 'mpc', 'mpc', 'baseline'],
  N: 1,
  dice: 'scenario',
  K: 16,
  oppModel: 'maxn',
  evalPreset: 'full',
  trading: true,
  placement: 'mpc',
  budget: 2
};

function buildSeatFields() {
  const box = $('seatFields');
  box.innerHTML = '';
  for (let p = 0; p < 4; p++) {
    const field = el('div', { class: 'field' });
    field.appendChild(el('label', { for: 'seatPlay' + p, text: 'Seat ' + (p + 1) + ' (' + PLAYER_NAMES[p] + '): Play / Watch' }));
    const row = el('div', { class: 'row' });
    const playSel = el('select', { id: 'seatPlay' + p, 'aria-label': 'Play seat ' + (p + 1) });
    if (p === 0) {
      playSel.appendChild(el('option', { value: 'human', text: 'You' }));
      playSel.disabled = true;
    } else {
      for (const c of SEAT_CHOICES) {
        playSel.appendChild(el('option', { value: c.value, text: c.label }));
      }
      playSel.value = settings.playSeats[p];
    }
    const watchSel = el('select', { id: 'seatWatch' + p, 'aria-label': 'Watch seat ' + (p + 1) });
    for (const c of SEAT_CHOICES) {
      watchSel.appendChild(el('option', { value: c.value, text: c.label }));
    }
    watchSel.value = settings.watchSeats[p];
    row.appendChild(playSel);
    row.appendChild(watchSel);
    field.appendChild(row);
    box.appendChild(field);
  }
}

function readSettings() {
  settings.nP = parseInt($('setPlayers').value, 10);
  settings.vpTarget = Math.max(3, parseInt($('setVp').value, 10) || 10);
  settings.layout = $('setLayout').value;
  for (let p = 1; p < 4; p++) {
    settings.playSeats[p] = $('seatPlay' + p).value;
  }
  for (let p = 0; p < 4; p++) {
    settings.watchSeats[p] = $('seatWatch' + p).value;
  }
  settings.N = parseInt($('setN').value, 10);
  settings.dice = $('setDice').value;
  settings.K = Math.max(1, parseInt($('setK').value, 10) || 16);
  settings.oppModel = $('setOpp').value;
  settings.evalPreset = $('setEval').value;
  settings.trading = $('setTrading').value === 'on';
  settings.placement = $('setPlacement').value;
  settings.budget = Math.max(0.2, parseFloat($('setBudget').value) || 2);
}

function makeSeatPolicy(choice) {
  const common = {
    dice: settings.dice,
    K: settings.K,
    params: settings.evalPreset,
    placement: settings.placement,
    timeBudgetMs: Math.round(settings.budget * 1000),
    setupTimeMs: Math.round(settings.budget * 500)
  };
  if (choice === 'baseline') {
    return C.makePolicy({ type: 'baseline' });
  }
  if (choice === 'greedy') {
    return C.makePolicy(Object.assign({}, common, { type: 'greedy', N: 0, timeBudgetMs: 0 }));
  }
  const N = settings.dice === 'exact' ? Math.min(settings.N, 1) : settings.N;
  return C.makePolicy(Object.assign({}, common, { type: 'mpc', N: N, oppModel: choice === 'robust' ? 'paranoid' : 'maxn' }));
}

// ===================================================================
// board drawing
// ===================================================================

function vpos(v) {
  return [C.GEO.vertexPos[v][0] * SCALE, C.GEO.vertexPos[v][1] * SCALE];
}

function hexPoints(h) {
  return C.GEO.hexVerts[h].map(function (v) {
    const p = vpos(v);
    return p[0].toFixed(1) + ',' + p[1].toFixed(1);
  }).join(' ');
}

function hexCenter(h) {
  return [C.GEO.hexCenter[h][0] * SCALE, C.GEO.hexCenter[h][1] * SCALE];
}

function drawToken(g, h, board, dim) {
  const num = board.hexNum[h];
  if (num === 0) {
    return;
  }
  const c = hexCenter(h);
  const hot = num === 6 || num === 8;
  svgEl('circle', { cx: c[0], cy: c[1], r: 15, fill: dim ? '#fff' : '#FBF7EC', stroke: 'rgba(0,0,0,0.18)' }, g);
  const t = svgEl('text', { x: c[0], y: c[1] + 4, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: hot ? '#B3261E' : '#20242B' }, g);
  t.textContent = num;
  const pips = C.PIPS[num];
  for (let i = 0; i < pips; i++) {
    svgEl('circle', { cx: c[0] - (pips - 1) * 1.9 + i * 3.8, cy: c[1] + 9, r: 1.1, fill: hot ? '#B3261E' : '#20242B' }, g);
  }
}

function drawPorts(g, board) {
  for (const port of board.ports) {
    const a = vpos(C.GEO.edgeVerts[port.edge][0]);
    const b = vpos(C.GEO.edgeVerts[port.edge][1]);
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const len = Math.sqrt(mx * mx + my * my);
    const lx = mx + mx / len * 26;
    const ly = my + my / len * 26;
    svgEl('line', { x1: a[0], y1: a[1], x2: lx, y2: ly, stroke: '#8A94A0', 'stroke-width': 1.5 }, g);
    svgEl('line', { x1: b[0], y1: b[1], x2: lx, y2: ly, stroke: '#8A94A0', 'stroke-width': 1.5 }, g);
    const generic = port.type === C.PORT_GENERIC;
    svgEl('rect', { x: lx - 25, y: ly - 10, width: 50, height: 20, rx: 10, fill: generic ? '#fff' : RES_COLORS[port.type], stroke: '#8A94A0' }, g);
    const t = svgEl('text', { x: lx, y: ly + 4, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 600, fill: generic || port.type === 2 || port.type === 3 ? '#15181D' : '#fff' }, g);
    t.textContent = generic ? '3:1' : '2:1 ' + C.RESOURCES[port.type];
  }
}

function drawBuildings(g, s) {
  for (let e = 0; e < C.GEO.numEdges; e++) {
    const owner = s.eOwner[e];
    if (owner < 0) {
      continue;
    }
    const a = vpos(C.GEO.edgeVerts[e][0]);
    const b = vpos(C.GEO.edgeVerts[e][1]);
    const ax = a[0] + (b[0] - a[0]) * 0.12;
    const ay = a[1] + (b[1] - a[1]) * 0.12;
    const bx = b[0] + (a[0] - b[0]) * 0.12;
    const by = b[1] + (a[1] - b[1]) * 0.12;
    svgEl('line', { x1: ax, y1: ay, x2: bx, y2: by, stroke: '#fff', 'stroke-width': 10, 'stroke-linecap': 'round' }, g);
    svgEl('line', { x1: ax, y1: ay, x2: bx, y2: by, stroke: PLAYER_COLORS[owner], 'stroke-width': 6.5, 'stroke-linecap': 'round' }, g);
  }
  for (let v = 0; v < C.GEO.numVerts; v++) {
    const owner = s.vOwner[v];
    if (owner < 0) {
      continue;
    }
    const p = vpos(v);
    if (s.vLevel[v] === 2) {
      svgEl('path', { d: 'M' + (p[0] - 11) + ' ' + (p[1] + 8) + 'h22v-11h-8v-5l-7-6l-7 6v16z', fill: PLAYER_COLORS[owner], stroke: '#fff', 'stroke-width': 2 }, g);
    } else {
      svgEl('path', { d: 'M' + (p[0] - 8) + ' ' + (p[1] + 7) + 'h16v-9l-8-7l-8 7z', fill: PLAYER_COLORS[owner], stroke: '#fff', 'stroke-width': 2 }, g);
    }
  }
}

// opts: { legalVertices, legalEdges, legalHexes (Sets), onVertex, onEdge, onHex, heat: {values, picksMpc, picksPip} }
function drawBoard(svg, s, opts) {
  const o = opts || {};
  svg.innerHTML = '';
  const g = svgEl('g', {}, svg);
  svgEl('rect', { x: -300, y: -280, width: 600, height: 560, rx: 14, fill: '#CFE0EE' }, g);
  const board = s.board;
  for (let h = 0; h < C.GEO.numHexes; h++) {
    const r = board.hexRes[h];
    const fill = o.heat ? '#EEF0F3' : RES_COLORS[r];
    const poly = svgEl('polygon', { points: hexPoints(h), fill: fill, stroke: '#F7F4EA', 'stroke-width': 3 }, g);
    poly.setAttribute('aria-label', (r === 5 ? 'desert' : C.RESOURCES[r] + ' ' + board.hexNum[h]));
    if (o.heat) {
      const c = hexCenter(h);
      const t = svgEl('text', { x: c[0], y: c[1] - 20, 'text-anchor': 'middle', 'font-size': 10, fill: '#59626E' }, g);
      t.textContent = r === 5 ? 'desert' : C.RESOURCES[r];
    }
    drawToken(g, h, board, o.heat);
  }
  if (!o.heat) {
    drawPorts(g, board);
  }
  if (o.legalHexes) {
    for (const h of o.legalHexes) {
      const poly = svgEl('polygon', { points: hexPoints(h), fill: 'rgba(255,255,255,0.25)', stroke: '#15181D', 'stroke-width': 2.5, 'stroke-dasharray': '6 4', style: 'cursor:pointer' }, g);
      poly.addEventListener('click', function () { o.onHex(h); });
    }
  }
  if (o.heat) {
    drawHeat(g, s, o.heat);
  } else {
    drawBuildings(g, s);
  }
  const rc = hexCenter(s.robber);
  svgEl('circle', { cx: rc[0] + 18, cy: rc[1] - 16, r: 9, fill: '#1F232A', stroke: '#fff', 'stroke-width': 2 }, g);
  if (o.legalEdges) {
    for (const e of o.legalEdges) {
      const a = vpos(C.GEO.edgeVerts[e][0]);
      const b = vpos(C.GEO.edgeVerts[e][1]);
      svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'rgba(36,86,201,0.55)', 'stroke-width': 7, 'stroke-dasharray': '5 4' }, g);
      const hit = svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'transparent', 'stroke-width': 16, style: 'cursor:pointer' }, g);
      hit.addEventListener('click', function () { o.onEdge(e); });
    }
  }
  if (o.legalVertices) {
    for (const v of o.legalVertices) {
      const p = vpos(v);
      const ring = svgEl('circle', { cx: p[0], cy: p[1], r: 9, fill: 'rgba(255,255,255,0.85)', stroke: '#2456C9', 'stroke-width': 2.5, 'stroke-dasharray': '3 2', style: 'cursor:pointer' }, g);
      ring.addEventListener('click', function () { o.onVertex(v); });
    }
  }
  if (o.onAnyEdge) {
    for (let e = 0; e < C.GEO.numEdges; e++) {
      if (o.legalEdges && o.legalEdges.has(e)) {
        continue;
      }
      const a = vpos(C.GEO.edgeVerts[e][0]);
      const b = vpos(C.GEO.edgeVerts[e][1]);
      const hit = svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'transparent', 'stroke-width': 10, style: 'cursor:pointer' }, g);
      hit.addEventListener('click', function () { o.onAnyEdge(e); });
    }
  }
  if (o.onAnyVertex) {
    for (let v = 0; v < C.GEO.numVerts; v++) {
      if (o.legalVertices && o.legalVertices.has(v)) {
        continue;
      }
      const p = vpos(v);
      const hit = svgEl('circle', { cx: p[0], cy: p[1], r: 10, fill: 'transparent', style: 'cursor:pointer' }, g);
      hit.addEventListener('click', function () { o.onAnyVertex(v); });
    }
  }
}

function drawHeat(g, s, heat) {
  let max = 0;
  for (const value of heat.values) {
    max = Math.max(max, value);
  }
  for (let v = 0; v < C.GEO.numVerts; v++) {
    const t = max > 0 ? heat.values[v] / max : 0;
    const r = Math.round(255 - t * (255 - 36));
    const gr = Math.round(255 - t * (255 - 86));
    const b = Math.round(255 - t * (255 - 201));
    const p = vpos(v);
    svgEl('circle', { cx: p[0], cy: p[1], r: 9.5, fill: 'rgb(' + r + ',' + gr + ',' + b + ')', stroke: '#6B7480', 'stroke-width': 0.8 }, g);
    if (t > 0.7) {
      const label = svgEl('text', { x: p[0], y: p[1] + 3.5, 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 700, fill: '#fff' }, g);
      label.textContent = heat.values[v].toFixed(heat.digits === undefined ? 1 : heat.digits);
    }
  }
  (heat.picksMpc || []).forEach(function (pick, i) {
    const p = vpos(pick.v);
    svgEl('circle', { cx: p[0], cy: p[1], r: 14, fill: 'none', stroke: PLAYER_COLORS[pick.player], 'stroke-width': 3.5 }, g);
    const t = svgEl('text', { x: p[0] + 15, y: p[1] - 10, 'font-size': 11, 'font-weight': 700, fill: PLAYER_COLORS[pick.player] }, g);
    t.textContent = String(i + 1);
  });
  (heat.picksPip || []).forEach(function (pick) {
    const p = vpos(pick.v);
    svgEl('rect', { x: p[0] - 13, y: p[1] - 13, width: 26, height: 26, fill: 'none', stroke: PLAYER_COLORS[pick.player], 'stroke-width': 1.6, 'stroke-dasharray': '3 2' }, g);
  });
}

// ===================================================================
// shared panels: players and log
// ===================================================================

function renderPlayers(box, game, labels) {
  const s = game.state;
  box.innerHTML = '';
  for (let p = 0; p < s.nP; p++) {
    const chips = el('div', { class: 'chips' });
    for (let r = 0; r < 5; r++) {
      const count = s.hand[p * 5 + r];
      chips.appendChild(el('span', { class: 'chip', style: 'background:' + RES_COLORS[r] + ';color:' + CHIP_TEXT[r], text: C.RESOURCES[r] + ' ' + (Math.round(count * 100) / 100), title: C.RESOURCES[r] }));
    }
    const extras = [];
    extras.push('left: ' + s.roadsLeft[p] + ' roads · ' + s.settLeft[p] + ' settl. · ' + s.cityLeft[p] + ' cities');
    if (s.lrHolder === p) {
      extras.push('longest road (' + s.roadLen[p] + ')');
    } else if (s.roadLen[p] >= 3) {
      extras.push('road ' + s.roadLen[p]);
    }
    const node = el('div', { class: 'player' + (s.cur === p && s.phase !== C.PHASE_OVER ? ' active' : '') }, [
      el('div', { class: 'bar', style: 'background:' + PLAYER_COLORS[p] }),
      el('div', {}, [
        el('div', { style: 'font-weight:600', text: 'P' + (p + 1) + ' · ' + labels[p] }),
        chips,
        el('div', { class: 'small muted', text: extras.join(' · ') })
      ]),
      el('div', { class: 'vp', text: C.victoryPoints(s, p) + ' VP' })
    ]);
    box.appendChild(node);
  }
}

function renderLog(box, game) {
  box.innerHTML = '';
  const entries = game.log.slice(-80).reverse();
  for (const e of entries) {
    const who = e.text.match(/^P(\d)/);
    const color = who ? PLAYER_COLORS[parseInt(who[1], 10) - 1] : '#15181D';
    box.appendChild(el('div', {}, [el('span', { class: 'muted mono', text: 't' + e.turn + ' ' }), el('span', { style: 'color:' + color, text: e.text })]));
  }
}

function headline(game, labels) {
  const s = game.state;
  if (s.phase === C.PHASE_OVER) {
    return s.winner >= 0 ? 'Game over: P' + (s.winner + 1) + ' (' + labels[s.winner] + ') wins after ' + s.turn + ' turns.' : 'Game over: draw at the turn cap.';
  }
  if (s.phase === C.PHASE_SETUP) {
    return 'Setup draft, pick ' + (s.setupStep + 1) + ' of ' + (2 * s.nP) + ': P' + (s.cur + 1) + ' to place';
  }
  return 'Turn ' + s.turn + ' · P' + (s.cur + 1) + ' to move' + (s.rolled ? ' · rolled ' + s.lastRoll : '');
}

// ===================================================================
// Play tab: you vs AI players
// ===================================================================

const play = { game: null, labels: [], mode: 'idle', resolver: null, busy: false, token: 0 };
const HUMAN = 0;

function playStatus(text, bad) {
  const node = $('playStatus');
  node.textContent = text;
  node.className = 'status' + (bad ? ' bad' : '');
}

function newPlayGame(seed) {
  play.token += 1;
  const policies = [{ name: 'You', kind: 'human' }];
  play.labels = ['You'];
  for (let p = 1; p < settings.nP; p++) {
    const policy = makeSeatPolicy(settings.playSeats[p]);
    policies.push(policy);
    play.labels.push(policy.name);
  }
  play.game = C.createGame({ seed: seed, nP: settings.nP, vpTarget: settings.vpTarget, layout: settings.layout, policies: policies, trading: settings.trading, record: true });
  play.mode = 'idle';
  play.resolver = null;
  hidePanels();
  playStatus('');
  runPlayLoop(play.token);
}

function hidePanels() {
  for (const id of ['panelBank', 'panelOffer', 'panelDiscard', 'panelIncoming', 'panelVictim']) {
    $(id).hidden = true;
  }
}

function waitForHuman(mode) {
  play.mode = mode;
  renderPlay();
  return new Promise(function (resolve) { play.resolver = resolve; });
}

function resolveHuman(value) {
  const resolve = play.resolver;
  play.resolver = null;
  play.mode = 'idle';
  if (resolve) {
    resolve(value);
  }
}

async function runPlayLoop(token) {
  const game = play.game;
  while (token === play.token && game.state.phase !== C.PHASE_OVER) {
    const s = game.state;
    if (s.phase === C.PHASE_MAIN && s.turn >= game.maxTurns) {
      s.phase = C.PHASE_OVER;
      break;
    }
    if (s.cur === HUMAN) {
      if (s.phase === C.PHASE_SETUP) {
        await humanSetup(token);
      } else {
        await humanTurn(token);
      }
    } else {
      play.busy = true;
      renderPlay();
      playStatus('P' + (s.cur + 1) + ' (' + play.labels[s.cur] + ') is thinking...');
      await sleep(60);
      if (token !== play.token) {
        return;
      }
      if (s.phase === C.PHASE_SETUP) {
        C.playSetupStep(game);
      } else {
        await aiTurn(token);
      }
      play.busy = false;
      playStatus('');
    }
    renderPlay();
    await sleep(40);
  }
  if (token === play.token) {
    renderPlay();
  }
}

async function humanSetup(token) {
  const s = play.game.state;
  playStatus('Place your settlement: click a ringed spot.');
  const v = await waitForHuman('setupSettlement');
  if (token !== play.token) {
    return;
  }
  C.logEvent(play.game, 'P1 placed a settlement at v' + v + ' (' + C.vertexLabel(s.board, v) + ')');
  C.doAction(s, { type: 'setupSettlement', v: v }, true);
  playStatus('Now place a road next to it.');
  const e = await waitForHuman('setupRoad');
  if (token !== play.token) {
    return;
  }
  C.doAction(s, { type: 'setupRoad', e: e }, true);
  C.checkInvariants(s);
}

async function resolveSevenAsync(token, game) {
  const s = game.state;
  for (let q = 0; q < s.nP; q++) {
    if (C.discardCount(s, q) === 0) {
      continue;
    }
    if (q === HUMAN) {
      const cards = await humanDiscard(token);
      if (token !== play.token) {
        return;
      }
      C.applyDiscardChoice(game, q, cards);
    } else {
      C.applyDiscardChoice(game, q, game.policies[q].chooseDiscard(s, q));
    }
  }
  if (s.cur === HUMAN) {
    playStatus('You rolled a 7: click a hex to move the robber.');
    const hex = await waitForHuman('robber');
    if (token !== play.token) {
      return;
    }
    const victims = C.robberVictims(s, hex, HUMAN);
    let victim = -1;
    if (victims.length === 1) {
      victim = victims[0];
    } else if (victims.length > 1) {
      victim = await chooseVictim(victims);
    }
    C.applyRobberChoice(game, hex, victim);
  } else {
    const choice = game.policies[s.cur].chooseRobber(s);
    C.applyRobberChoice(game, choice.hex, choice.victim);
  }
}

function chooseVictim(victims) {
  const box = $('victimButtons');
  box.innerHTML = '';
  $('panelVictim').hidden = false;
  return new Promise(function (resolve) {
    for (const q of victims) {
      box.appendChild(el('button', { class: 'btn', style: 'border-color:' + PLAYER_COLORS[q], text: 'P' + (q + 1) + ' (' + PLAYER_NAMES[q] + ')', onclick: function () { $('panelVictim').hidden = true; resolve(q); } }));
    }
  });
}

function humanDiscard(token) {
  const s = play.game.state;
  const k = C.discardCount(s, HUMAN);
  const picks = [0, 0, 0, 0, 0];
  $('discardCount').textContent = k;
  const box = $('discardPick');
  function redraw() {
    box.innerHTML = '';
    for (let r = 0; r < 5; r++) {
      const have = Math.round(s.hand[HUMAN * 5 + r]);
      box.appendChild(counter(C.RESOURCES[r] + ' (' + have + ')', picks[r], function (delta) {
        const next = picks[r] + delta;
        if (next >= 0 && next <= have) {
          picks[r] = next;
          redraw();
        }
      }));
    }
    const total = picks.reduce(function (a, b) { return a + b; }, 0);
    $('discardDo').disabled = total !== k;
  }
  redraw();
  $('panelDiscard').hidden = false;
  playStatus('A 7 was rolled and you hold more than 7 cards: choose ' + k + ' to discard.');
  return new Promise(function (resolve) {
    $('discardDo').onclick = function () {
      $('panelDiscard').hidden = true;
      resolve(picks.slice());
    };
  });
}

function counter(label, value, onChange) {
  return el('span', { class: 'counter' }, [
    el('button', { text: '-', 'aria-label': 'less ' + label, onclick: function () { onChange(-1); } }),
    el('span', { class: 'mono', text: label + ': ' + value }),
    el('button', { text: '+', 'aria-label': 'more ' + label, onclick: function () { onChange(1); } })
  ]);
}

async function humanTurn(token) {
  const game = play.game;
  const s = game.state;
  playStatus('Your turn: roll the dice.');
  await waitForHuman('preRoll');
  if (token !== play.token) {
    return;
  }
  const sum = C.rollDice(game.diceRng);
  C.doAction(s, { type: 'rollResult', sum: sum }, false);
  game.rolls.push(sum);
  C.logEvent(game, 'P1 rolled ' + sum);
  if (sum === 7) {
    await resolveSevenAsync(token, game);
    if (token !== play.token) {
      return;
    }
  }
  C.checkInvariants(s);
  playStatus('Build, trade, or end your turn.');
  await waitForHuman('main');
  if (token !== play.token) {
    return;
  }
  C.recordTimeline(game);
}

async function aiTurn(token) {
  const game = play.game;
  const s = game.state;
  const p = s.cur;
  const policy = game.policies[p];
  const sum = C.rollDice(game.diceRng);
  C.doAction(s, { type: 'rollResult', sum: sum }, false);
  game.rolls.push(sum);
  C.logEvent(game, 'P' + (p + 1) + ' rolled ' + sum);
  if (sum === 7) {
    await resolveSevenAsync(token, game);
    if (token !== play.token) {
      return;
    }
  }
  C.checkInvariants(s);
  if (game.trading && policy.proposeTrades && policy.cfg) {
    for (let r = 0; r < C.MAX_PLAYER_TRADES; r++) {
      if (s.tradesThisTurn >= C.MAX_PLAYER_TRADES) {
        break;
      }
      const round = C.beginTradeRound(game);
      for (const entry of round.ranked) {
        let answer;
        if (entry.offer.to === HUMAN) {
          answer = await askHumanAboutOffer(token, entry);
          if (token !== play.token) {
            return;
          }
        } else {
          answer = game.policies[entry.offer.to].respondToTrade(s, entry.offer, game);
        }
        if (C.answerOffer(game, round, entry, answer)) {
          break;
        }
      }
      C.endTradeRound(game, round);
      renderPlay();
      if (!round.executed) {
        break;
      }
    }
  }
  if (s.phase === C.PHASE_OVER) {
    return;
  }
  const snapshot = C.cloneState(s);
  const result = policy.chooseTurn(s, game);
  for (const a of result.actions) {
    C.doAction(s, a, true);
    if (s.phase === C.PHASE_OVER) {
      break;
    }
  }
  if (result.info) {
    game.decisions.push({ turn: snapshot.turn, player: p, info: result.info, state: snapshot, actions: result.actions, cfg: policy.cfg });
  }
  if (result.actions.length > 0) {
    C.logEvent(game, 'P' + (p + 1) + ': ' + C.planLabel(s.board, { actions: result.actions }));
  }
  C.checkInvariants(s);
  if (s.phase !== C.PHASE_OVER) {
    C.doAction(s, { type: 'end' }, true);
  }
  C.recordTimeline(game);
}

function askHumanAboutOffer(token, entry) {
  const o = entry.offer;
  $('incomingText').innerHTML = '<strong style="color:' + PLAYER_COLORS[o.from] + '">P' + (o.from + 1) + '</strong> offers you <strong>' +
    escapeHtml(C.cardsLabel(o.give)) + '</strong> for your <strong>' + escapeHtml(C.cardsLabel(o.get)) + '</strong>.' +
    '<div class="small muted">Its own MPC values this trade at &Delta;V = ' + fmtSigned(entry.dVprop) + ' for itself.</div>';
  $('panelIncoming').hidden = false;
  playStatus('You have a trade offer.');
  return new Promise(function (resolve) {
    $('incomingYes').onclick = function () { $('panelIncoming').hidden = true; resolve({ dV: 1, human: true }); };
    $('incomingNo').onclick = function () { $('panelIncoming').hidden = true; resolve({ dV: -1, human: true }); };
  });
}

function playClickVertex(v) {
  const game = play.game;
  const s = game.state;
  if (play.mode === 'setupSettlement') {
    const reason = C.illegalReason(s, { type: 'setupSettlement', v: v });
    if (reason) {
      playStatus(reason, true);
      return;
    }
    resolveHuman(v);
    return;
  }
  if (play.mode === 'build-settlement' || play.mode === 'build-city') {
    const kind = play.mode === 'build-city' ? 'city' : 'settlement';
    tryHumanAction({ type: 'build', kind: kind, at: v });
  }
}

function playClickAnyVertex(v) {
  const s = play.game.state;
  if (play.mode === 'setupSettlement') {
    playStatus(C.illegalReason(s, { type: 'setupSettlement', v: v }) || 'Pick a ringed spot.', true);
  } else if (play.mode === 'build-settlement' || play.mode === 'build-city') {
    const kind = play.mode === 'build-city' ? 'city' : 'settlement';
    playStatus(C.illegalReason(s, { type: 'build', kind: kind, at: v }) || 'Pick a ringed spot.', true);
  }
}

function playClickAnyEdge(e) {
  const s = play.game.state;
  if (play.mode === 'setupRoad') {
    playStatus(C.illegalReason(s, { type: 'setupRoad', e: e }) || 'Pick a highlighted edge.', true);
  } else if (play.mode === 'build-road') {
    playStatus(C.illegalReason(s, { type: 'build', kind: 'road', at: e }) || 'Pick a highlighted edge.', true);
  }
}

function playClickEdge(e) {
  const s = play.game.state;
  if (play.mode === 'setupRoad') {
    const reason = C.illegalReason(s, { type: 'setupRoad', e: e });
    if (reason) {
      playStatus(reason, true);
      return;
    }
    resolveHuman(e);
    return;
  }
  if (play.mode === 'build-road') {
    tryHumanAction({ type: 'build', kind: 'road', at: e });
  }
}

function playClickHex(h) {
  if (play.mode === 'robber') {
    resolveHuman(h);
  }
}

function tryHumanAction(action) {
  const game = play.game;
  const s = game.state;
  const reason = C.illegalReason(s, action);
  if (reason) {
    playStatus(reason, true);
    return false;
  }
  C.doAction(s, action, true);
  C.logEvent(game, 'P1: ' + C.actionLabel(s.board, action));
  C.checkInvariants(s);
  play.mode = 'main';
  playStatus(s.phase === C.PHASE_OVER ? 'You win!' : 'Done. Build, trade, or end your turn.');
  if (s.phase === C.PHASE_OVER) {
    resolveHuman(true);
  }
  renderPlay();
  return true;
}

function legalFor(mode) {
  const s = play.game.state;
  const out = {};
  if (mode === 'setupSettlement') {
    out.legalVertices = new Set(C.legalSetupSettlements(s));
  } else if (mode === 'setupRoad') {
    out.legalEdges = new Set(C.legalSetupRoads(s));
  } else if (mode === 'build-road') {
    out.legalEdges = new Set(C.legalRoadSpots(s, HUMAN));
  } else if (mode === 'build-settlement') {
    out.legalVertices = new Set(C.legalSettlementSpots(s, HUMAN));
  } else if (mode === 'build-city') {
    out.legalVertices = new Set(C.legalCitySpots(s, HUMAN));
  } else if (mode === 'robber') {
    const hexes = new Set();
    for (let h = 0; h < C.GEO.numHexes; h++) {
      if (h !== s.robber) {
        hexes.add(h);
      }
    }
    out.legalHexes = hexes;
  }
  return out;
}

function renderPlay() {
  const game = play.game;
  if (!game) {
    return;
  }
  const s = game.state;
  const legal = legalFor(play.mode);
  drawBoard($('playBoard'), s, Object.assign(legal, { onVertex: playClickVertex, onEdge: playClickEdge, onHex: playClickHex, onAnyVertex: (play.mode === 'setupSettlement' || play.mode.startsWith('build-s') || play.mode === 'build-city') ? playClickAnyVertex : null, onAnyEdge: (play.mode === 'setupRoad' || play.mode === 'build-road') ? playClickAnyEdge : null }));
  $('playHeadline').textContent = headline(game, play.labels);
  $('playHint').textContent = play.busy ? 'AI thinking...' : '';
  renderPlayers($('playPlayers'), game, play.labels);
  renderLog($('playLog'), game);
  const myTurn = s.phase === C.PHASE_MAIN && s.cur === HUMAN;
  const main = myTurn && (play.mode === 'main' || play.mode.startsWith('build-'));
  $('actRoll').disabled = !(myTurn && play.mode === 'preRoll');
  $('actRoad').disabled = !(main && C.hasResources(s, HUMAN, C.COST.road) && C.legalRoadSpots(s, HUMAN).length > 0);
  $('actSettlement').disabled = !(main && C.hasResources(s, HUMAN, C.COST.settlement) && C.legalSettlementSpots(s, HUMAN).length > 0);
  $('actCity').disabled = !(main && C.hasResources(s, HUMAN, C.COST.city) && C.legalCitySpots(s, HUMAN).length > 0);
  $('actBank').disabled = !main;
  $('actOffer').disabled = !(main && settings.trading && s.tradesThisTurn < C.MAX_PLAYER_TRADES);
  $('actEnd').disabled = !main;
  for (const id of ['actRoad', 'actSettlement', 'actCity']) {
    $(id).classList.toggle('on', play.mode === 'build-' + id.slice(3).toLowerCase());
  }
  if (s.phase === C.PHASE_OVER) {
    playStatus(headline(game, play.labels));
  }
}

function setupPlayControls() {
  $('actRoll').onclick = function () {
    if (play.mode === 'preRoll') {
      resolveHuman(true);
    }
  };
  const builds = { actRoad: 'build-road', actSettlement: 'build-settlement', actCity: 'build-city' };
  for (const id in builds) {
    $(id).onclick = function () {
      play.mode = play.mode === builds[id] ? 'main' : builds[id];
      playStatus(play.mode === 'main' ? '' : 'Click a highlighted spot.');
      renderPlay();
    };
  }
  $('actEnd').onclick = function () {
    hidePanels();
    C.doAction(play.game.state, { type: 'end' }, true);
    resolveHuman(true);
  };
  $('actBank').onclick = function () {
    const s = play.game.state;
    const rates = C.bankRates(s, HUMAN);
    const give = $('bankGive');
    const get = $('bankGet');
    give.innerHTML = '';
    get.innerHTML = '';
    for (let r = 0; r < 5; r++) {
      give.appendChild(el('option', { value: r, text: rates[r] + ' ' + C.RESOURCES[r] }));
      get.appendChild(el('option', { value: r, text: C.RESOURCES[r] }));
    }
    $('bankRates').textContent = 'your rates: ' + rates.map(function (x, r) { return C.RESOURCES[r] + ' ' + x + ':1'; }).join(', ');
    $('panelBank').hidden = false;
  };
  $('bankDo').onclick = function () {
    const action = { type: 'bank', give: parseInt($('bankGive').value, 10), get: parseInt($('bankGet').value, 10) };
    if (tryHumanAction(action)) {
      $('panelBank').hidden = true;
    }
  };
  $('actOffer').onclick = openOfferPanel;
  $('offerDo').onclick = proposeHumanOffer;
  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.onclick = function () { $(b.getAttribute('data-close')).hidden = true; };
  });
}

const offerDraft = { to: 1, give: [0, 0, 0, 0, 0], get: [0, 0, 0, 0, 0] };

function openOfferPanel() {
  const s = play.game.state;
  const to = $('offerTo');
  to.innerHTML = '';
  for (let p = 1; p < s.nP; p++) {
    to.appendChild(el('option', { value: p, text: 'P' + (p + 1) + ' (' + play.labels[p] + ')' }));
  }
  offerDraft.give = [0, 0, 0, 0, 0];
  offerDraft.get = [0, 0, 0, 0, 0];
  $('offerResult').textContent = '';
  to.onchange = drawOfferCounters;
  drawOfferCounters();
  $('panelOffer').hidden = false;
}

function drawOfferCounters() {
  for (const side of ['give', 'get']) {
    const box = $(side === 'give' ? 'offerGive' : 'offerGet');
    box.innerHTML = '';
    for (let r = 0; r < 5; r++) {
      box.appendChild(counter(C.RESOURCES[r], offerDraft[side][r], function (delta) {
        const next = offerDraft[side][r] + delta;
        if (next >= 0 && next <= 2) {
          offerDraft[side][r] = next;
          drawOfferCounters();
        }
      }));
    }
  }
}

function proposeHumanOffer() {
  const game = play.game;
  const s = game.state;
  const to = parseInt($('offerTo').value, 10);
  const offer = { from: HUMAN, to: to, give: offerDraft.give.slice(), get: offerDraft.get.slice() };
  const reason = C.illegalReason(s, { type: 'trade', from: HUMAN, to: to, give: offer.give, get: offer.get });
  if (reason) {
    $('offerResult').textContent = reason;
    return;
  }
  const answer = game.policies[to].respondToTrade(s, offer, game);
  const entry = { offer: offer, dVprop: null, dVresp: answer.dV, outcome: '', reason: '', screenProp: null, screenResp: null };
  const round = { proposer: HUMAN, leader: C.leaderOf(s), ranked: [entry], considered: [entry], enumerated: 1, executed: null, humanProposer: true };
  const executed = C.answerOffer(game, round, entry, { dV: answer.dV, human: false });
  C.endTradeRound(game, round);
  $('offerResult').textContent = executed ? 'Accepted (their dV ' + fmtSigned(answer.dV) + ').' : 'Refused (their dV ' + fmtSigned(answer.dV) + ').';
  renderPlay();
}

// ===================================================================
// Watch tab: AI vs AI with step / play / pause
// ===================================================================

const watch = { game: null, labels: [], timer: null, running: false };

function newWatchGame(seed) {
  stopWatch();
  const policies = [];
  watch.labels = [];
  for (let p = 0; p < settings.nP; p++) {
    const policy = makeSeatPolicy(settings.watchSeats[p]);
    policies.push(policy);
    watch.labels.push(policy.name);
  }
  watch.game = C.createGame({ seed: seed, nP: settings.nP, vpTarget: settings.vpTarget, layout: settings.layout, policies: policies, trading: settings.trading, record: true });
  renderWatch();
}

function watchStepOnce() {
  const game = watch.game;
  if (game.state.phase === C.PHASE_OVER) {
    stopWatch();
    return;
  }
  const start = Date.now();
  C.stepGame(game);
  $('watchInv').textContent = 'Invariants checked: cards conserved, no negative hands, VP matches board, every trade had both dV > ε. Last step ' + (Date.now() - start) + ' ms.';
  renderWatch();
}

function stopWatch() {
  watch.running = false;
  if (watch.timer) {
    clearTimeout(watch.timer);
    watch.timer = null;
  }
  $('watchPlay').textContent = 'Play';
}

function watchTick() {
  if (!watch.running) {
    return;
  }
  watchStepOnce();
  const speed = parseInt($('watchSpeed').value, 10);
  const delay = Math.round(1200 * Math.pow(0.55, speed));
  if (watch.game.state.phase !== C.PHASE_OVER) {
    watch.timer = setTimeout(watchTick, delay);
  } else {
    stopWatch();
  }
}

function renderWatch() {
  const game = watch.game;
  drawBoard($('watchBoard'), game.state, {});
  $('watchHeadline').textContent = headline(game, watch.labels);
  renderPlayers($('watchPlayers'), game, watch.labels);
  renderLog($('watchLog'), game);
}

function setupWatchControls() {
  $('watchStep').onclick = function () {
    stopWatch();
    watchStepOnce();
  };
  $('watchPlay').onclick = function () {
    if (watch.running) {
      stopWatch();
    } else {
      watch.running = true;
      $('watchPlay').textContent = 'Pause';
      watchTick();
    }
  };
}

// ===================================================================
// Inside the MPC
// ===================================================================

function selectedGame(selectId) {
  return $(selectId).value === 'play' ? play.game : watch.game;
}

function refreshDecisionList() {
  const game = selectedGame('mpcGame');
  const sel = $('mpcDecision');
  const previous = sel.value;
  sel.innerHTML = '';
  const decisions = game ? game.decisions.filter(function (d) { return d.info && d.info.explain; }) : [];
  decisions.forEach(function (d, i) {
    const label = 'Turn ' + d.turn + ' · P' + (d.player + 1) + ' · ' + game.policies[d.player].name + ' · ' + d.info.explain.candidates.length + ' plans';
    sel.appendChild(el('option', { value: String(game.decisions.indexOf(d)), text: label }));
  });
  if (decisions.length === 0) {
    $('mpcEmpty').hidden = false;
    $('mpcBody').hidden = true;
    return;
  }
  $('mpcEmpty').hidden = true;
  $('mpcBody').hidden = false;
  const values = Array.from(sel.options).map(function (o) { return o.value; });
  sel.value = values.indexOf(previous) >= 0 ? previous : values[values.length - 1];
  renderDecision();
}

function renderDecision() {
  const game = selectedGame('mpcGame');
  const d = game.decisions[parseInt($('mpcDecision').value, 10)];
  if (!d) {
    return;
  }
  const info = d.info.explain;
  $('mpcRerunResult').textContent = '';
  $('mpcWhy').textContent = info.sentence;
  const cfg = d.cfg;
  $('mpcMeta').textContent = 'Horizon reached N = ' + info.effectiveN + ' of ' + cfg.N + (cfg.timeBudgetMs > 0 ? ' (budget ' + (cfg.timeBudgetMs / 1000).toFixed(1) + ' s)' : '') +
    ' · ' + (info.nodes || 0).toLocaleString() + ' nodes · ' + info.timeMs + ' ms · dice ' + cfg.dice + (cfg.dice === 'scenario' ? ' K=' + cfg.K : '') +
    ' · opponents ' + (cfg.oppModel === 'paranoid' ? 'paranoid (min-max)' : 'max^n') + ' · terminal cost ' + describeParams(cfg.params);
  const table = $('mpcTable');
  table.innerHTML = '';
  const head = el('tr', {}, ['#', 'Plan (trades and builds)', 'E[W]', 'VP', 'prod', 'spots', 'hand', 'cards>7', 'rival'].map(function (h) { return el('th', { text: h }); }));
  table.appendChild(head);
  for (const c of info.candidates) {
    const t = c.terms;
    table.appendChild(el('tr', { class: c.chosen ? 'chosen' : '' }, [
      el('td', { class: 'mono', text: String(c.rank) }),
      el('td', { text: c.label }),
      el('td', { class: 'mono', style: 'font-weight:600', text: fmt(c.value) }),
      el('td', { class: 'mono', text: fmt(t.vp, 1) }),
      el('td', { class: 'mono', text: fmt(t.prod) }),
      el('td', { class: 'mono', text: fmt(t.spots) }),
      el('td', { class: 'mono', text: fmt(t.hand) }),
      el('td', { class: 'mono', text: fmt(t.cards) }),
      el('td', { class: 'mono', text: fmt(t.rival) })
    ]));
  }
  drawPredictionChart(game, d);
  renderPV(game, d);
}

function describeParams(params) {
  if (!params) {
    return 'default';
  }
  if (params.terminal === 'vp') {
    return 'VP only';
  }
  if (params.kappa === 0 && params.eta === 0) {
    return 'V_f (spec)';
  }
  return 'V_f + extensions';
}

function renderPV(game, d) {
  const box = $('mpcPV');
  box.innerHTML = '';
  const st = C.cloneState(d.state);
  for (const a of d.actions) {
    C.doAction(st, a, false);
  }
  const cfg = Object.assign({}, d.cfg, { N: d.info.effectiveN, timeBudgetMs: 0 });
  let line;
  try {
    line = C.principalVariation(d.state, { actions: d.actions, state: st }, cfg);
  } catch (err) {
    line = [];
  }
  for (const step of line) {
    box.appendChild(el('div', { style: 'display:grid;grid-template-columns:92px 1fr;gap:8px;border-bottom:1px solid #EEF0F3;padding:3px 0' }, [
      el('span', { style: 'font-weight:600;color:' + PLAYER_COLORS[step.player], text: 'P' + (step.player + 1) + ' · ' + step.note }),
      el('span', { text: step.label })
    ]));
  }
  box.appendChild(el('div', { class: 'muted', text: 'Shown with expected (nominal) dice. Only the first step is executed; next turn the real dice and moves come in and the problem is solved again.' }));
}

function drawPredictionChart(game, d) {
  const svg = $('mpcChart');
  svg.innerHTML = '';
  const nP = game.state.nP;
  const N = d.info.effectiveN;
  const traj = d.info.predictedVP;
  const W = 360;
  const H = 230;
  const left = 30;
  const right = 10;
  const top = 10;
  const bottom = 28;
  const steps = Math.max(N, 1) + 2;
  // actual VP after the deciding player's turn d rounds later
  const actual = [];
  for (let k = 0; k <= steps; k++) {
    const turn = d.turn + k * nP;
    const entry = game.timeline.find(function (t) { return t.turn === turn; });
    actual.push(entry ? entry.vp : null);
  }
  let maxVp = 4;
  for (const row of actual) {
    if (row) {
      maxVp = Math.max(maxVp, Math.max.apply(null, row));
    }
  }
  for (let i = 0; i < traj.length; i++) {
    maxVp = Math.max(maxVp, traj[i]);
  }
  maxVp = Math.ceil(maxVp + 1);
  function x(k) {
    return left + (W - left - right) * k / steps;
  }
  function y(vp) {
    return top + (H - top - bottom) * (1 - vp / maxVp);
  }
  for (let v = 0; v <= maxVp; v += 2) {
    svgEl('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), stroke: '#E3E6EA' }, svg);
    const t = svgEl('text', { x: left - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: '#4A525D' }, svg);
    t.textContent = v;
  }
  for (let k = 0; k <= steps; k++) {
    const t = svgEl('text', { x: x(k), y: H - 8, 'text-anchor': 'middle', 'font-size': 12, fill: '#4A525D' }, svg);
    t.textContent = k === 0 ? 'now' : '+' + k + ' rd';
  }
  svgEl('line', { x1: x(N), x2: x(N), y1: top, y2: H - bottom, stroke: '#9AA3AE', 'stroke-dasharray': '2 3' }, svg);
  for (let p = 0; p < nP; p++) {
    const pts = [];
    for (let k = 0; k <= steps; k++) {
      if (actual[k]) {
        pts.push(x(k).toFixed(1) + ',' + y(actual[k][p]).toFixed(1));
      }
    }
    if (pts.length > 1) {
      svgEl('polyline', { points: pts.join(' '), fill: 'none', stroke: PLAYER_COLORS[p], 'stroke-width': p === d.player ? 3 : 1.8 }, svg);
    }
    const pred = [];
    for (let k = 0; k <= N; k++) {
      pred.push(x(k).toFixed(1) + ',' + y(traj[k * nP + p]).toFixed(1));
    }
    if (pred.length > 1) {
      svgEl('polyline', { points: pred.join(' '), fill: 'none', stroke: PLAYER_COLORS[p], 'stroke-width': p === d.player ? 2.4 : 1.4, 'stroke-dasharray': '6 4', opacity: 0.85 }, svg);
    }
  }
}

function rerunDecision() {
  const game = selectedGame('mpcGame');
  const d = game.decisions[parseInt($('mpcDecision').value, 10)];
  if (!d) {
    return;
  }
  const cfg = Object.assign({}, d.cfg, { N: d.info.effectiveN, timeBudgetMs: 0, seed: game.seed });
  const result = C.solve(d.state, cfg);
  const same = JSON.stringify(result.best.plan.actions) === JSON.stringify(d.actions);
  const sameValue = Math.abs(result.best.score - d.info.value) < 1e-9;
  $('mpcRerunResult').textContent = same && sameValue ? 'Reproduced: same plan, same value (' + fmt(result.best.score) + ').' : 'Different result: ' + C.planLabel(d.state.board, result.best.plan) + ' (' + fmt(result.best.score) + ').';
}

// ===================================================================
// Trades tab
// ===================================================================

function refreshTradeRounds() {
  const game = selectedGame('tradeGame');
  const sel = $('tradeRound');
  const previous = sel.value;
  sel.innerHTML = '';
  if (!game) {
    return;
  }
  game.tradeLog.forEach(function (round, i) {
    const executed = round.offers.filter(function (o) { return o.outcome === 'executed'; }).length;
    sel.appendChild(el('option', { value: String(i), text: 'Turn ' + round.turn + ' · P' + (round.proposer + 1) + ' proposes · ' + (executed ? 'trade made' : 'no trade') }));
  });
  const values = Array.from(sel.options).map(function (o) { return o.value; });
  let fallback = values.length ? values[values.length - 1] : '';
  for (let i = game.tradeLog.length - 1; i >= 0; i--) {
    if (game.tradeLog[i].offers.some(function (o) { return o.outcome === 'executed' || o.outcome === 'refused'; })) {
      fallback = String(i);
      break;
    }
  }
  sel.value = values.indexOf(previous) >= 0 ? previous : fallback;
  let executed = 0;
  let asked = 0;
  for (const round of game.tradeLog) {
    for (const o of round.offers) {
      if (o.outcome === 'executed') {
        executed += 1;
      }
      if (o.outcome === 'executed' || o.outcome === 'refused') {
        asked += 1;
      }
    }
  }
  $('tradeSummary').textContent = 'This game: ' + game.tradeLog.length + ' trade rounds, ' + asked + ' offers asked, ' + executed + ' executed.';
  renderTradeRound();
}

function renderTradeRound() {
  const game = selectedGame('tradeGame');
  const table = $('tradeTable');
  table.innerHTML = '';
  if (!game || game.tradeLog.length === 0) {
    table.appendChild(el('tr', {}, [el('td', { class: 'muted', text: 'No trade rounds yet (trading must be on and an MPC player must be proposing).' })]));
    return;
  }
  const round = game.tradeLog[parseInt($('tradeRound').value, 10)];
  if (!round) {
    return;
  }
  const showAll = $('tradeShowAll').checked;
  let offers = round.offers.filter(function (o) { return showAll || o.outcome !== 'screened out'; });
  offers.sort(function (a, b) {
    const rank = { executed: 0, refused: 1, 'not proposed': 2, 'not asked': 3, 'screened out': 4 };
    return (rank[a.outcome] - rank[b.outcome]) || ((b.dVprop || b.screenProp || 0) - (a.dVprop || a.screenProp || 0));
  });
  offers = offers.slice(0, 200);
  table.appendChild(el('tr', {}, ['To', 'Proposer gives', 'Proposer gets', 'ΔV proposer', 'ΔV responder', 'Outcome', 'Reason'].map(function (h) { return el('th', { text: h }); })));
  for (const o of offers) {
    const cls = o.outcome === 'executed' ? 'ok' : (o.outcome === 'refused' ? 'no' : 'skip');
    const dvp = o.dVprop !== undefined && o.dVprop !== null ? fmtSigned(o.dVprop) : (o.screenProp !== null && o.screenProp !== undefined ? '~' + fmtSigned(o.screenProp) : '-');
    const dvr = o.dVresp !== undefined && o.dVresp !== null ? fmtSigned(o.dVresp) : (o.screenResp !== null && o.screenResp !== undefined ? '~' + fmtSigned(o.screenResp) : '-');
    table.appendChild(el('tr', {}, [
      el('td', { style: 'font-weight:600;color:' + PLAYER_COLORS[o.to], text: 'P' + (o.to + 1) }),
      el('td', { text: C.cardsLabel(o.give) }),
      el('td', { text: C.cardsLabel(o.get) }),
      el('td', { class: 'mono', text: dvp }),
      el('td', { class: 'mono', text: dvr }),
      el('td', {}, [el('span', { class: 'badge ' + cls, text: o.outcome })]),
      el('td', { class: 'small', text: o.reason })
    ]));
  }
  if (!showAll) {
    const hidden = round.offers.length - offers.length;
    table.appendChild(el('tr', {}, [el('td', { colspan: 7, class: 'small muted', text: round.enumerated + ' legal offers enumerated; ' + hidden + ' screened out by the cheap check (tick the box to see them). Values marked ~ come from the cheap check.' })]));
  }
}

// ===================================================================
// Placement tab
// ===================================================================

const placement = { mode: 'score', draft: null };

function placementBaseState() {
  const game = play.game || watch.game;
  return C.newState(game.state.board, game.state.nP, game.state.vpTarget);
}

function renderPlacement() {
  const s = placementBaseState();
  const values = [];
  for (let v = 0; v < C.GEO.numVerts; v++) {
    values.push(placement.mode === 'score' ? C.vertexScore(s, 0, v).total : C.vertexPips(s.board, v));
  }
  const draft = placement.draft;
  drawBoard($('placeBoard'), s, { heat: { values: values, digits: placement.mode === 'score' ? 1 : 0, picksMpc: draft ? draft.mpc : [], picksPip: draft ? draft.pip : [] } });
  $('heatScore').classList.toggle('on', placement.mode === 'score');
  $('heatPips').classList.toggle('on', placement.mode === 'pips');
  const table = $('draftTable');
  table.innerHTML = '';
  if (!draft) {
    table.appendChild(el('tr', {}, [el('td', { class: 'muted', text: 'Press "Run both drafts" to compare the MPC draft with the pip-count draft on this board.' })]));
    $('draftMeta').textContent = '';
    return;
  }
  table.appendChild(el('tr', {}, ['Pick', 'Player', 'MPC pick', 'v(s)', 'pips', 'Pip-count pick'].map(function (h) { return el('th', { text: h }); })));
  for (let i = 0; i < draft.mpc.length; i++) {
    const m = draft.mpc[i];
    const q = draft.pip[i];
    table.appendChild(el('tr', {}, [
      el('td', { class: 'mono', text: String(i + 1) }),
      el('td', { style: 'font-weight:600;color:' + PLAYER_COLORS[m.player], text: 'P' + (m.player + 1) }),
      el('td', { class: 'small', text: shortVertex(s.board, m.v) }),
      el('td', { class: 'mono', text: fmt(m.score, 1) }),
      el('td', { class: 'mono', text: String(C.vertexPips(s.board, m.v)) }),
      el('td', { class: 'small muted', text: q.v === m.v ? 'same' : shortVertex(s.board, q.v) + ' (' + C.vertexPips(s.board, q.v) + ')' })
    ]));
  }
  $('draftMeta').textContent = 'MPC draft search depth: ' + draft.depths.join(', ') + ' plies (iterative deepening within ' + settings.budget + ' s per pick). End-of-setup W: MPC draft ' + draft.wMpc.map(function (w) { return fmtSigned(w); }).join(' / ') + '; pip draft ' + draft.wPip.map(function (w) { return fmtSigned(w); }).join(' / ') + '.';
}

function shortVertex(board, v) {
  const parts = [];
  for (const h of C.GEO.vertHexes[v]) {
    const r = board.hexRes[h];
    parts.push(r === 5 ? 'desert' : C.RESOURCES[r] + board.hexNum[h]);
  }
  const port = board.portOfVertex[v];
  if (port >= 0) {
    parts.push(port === C.PORT_GENERIC ? '3:1' : '2:1 ' + C.RESOURCES[port]);
  }
  return parts.join(' · ');
}

function runDrafts() {
  const base = placementBaseState();
  const params = C.evalParams(settings.evalPreset);
  let s = C.cloneState(base);
  const mpc = [];
  const depths = [];
  while (s.phase === C.PHASE_SETUP) {
    const p = s.cur;
    const choice = C.chooseSetupMaxn(s, { params: params, timeBudgetMs: Math.round(settings.budget * 1000 / 4) });
    mpc.push({ v: choice.v, player: p, score: C.vertexScore(s, p, choice.v).total });
    depths.push(choice.depth);
    C.doSetupSettlement(s, choice.v);
    C.doSetupRoad(s, choice.e);
  }
  const wMpc = Array.from(C.relativeValues(s, params));
  let t = C.cloneState(base);
  const pip = [];
  const baseline = C.makeBaselinePolicy();
  while (t.phase === C.PHASE_SETUP) {
    const p = t.cur;
    const choice = baseline.chooseSetup(t);
    pip.push({ v: choice.v, player: p });
    C.doSetupSettlement(t, choice.v);
    C.doSetupRoad(t, choice.e);
  }
  const wPip = Array.from(C.relativeValues(t, params));
  placement.draft = { mpc: mpc, pip: pip, depths: depths, wMpc: wMpc, wPip: wPip };
  renderPlacement();
}

// ===================================================================
// Experiments tab
// ===================================================================

function experimentRows(id) {
  return RESULTS && RESULTS.experiments && RESULTS.experiments[id] ? RESULTS.experiments[id].rows : [];
}

function drawHeadlineChart() {
  const svg = $('expChart');
  svg.innerHTML = '';
  const series = [
    { id: 'E2a', label: 'vs 3 baseline players', color: '#2456C9' },
    { id: 'E2b', label: 'vs 3 MPC players at N=1', color: '#C4601D' }
  ];
  const W = 640;
  const H = 300;
  const left = 50;
  const right = 20;
  const top = 16;
  const bottom = 56;
  const maxN = 3;
  let maxRate = 0.5;
  for (const sr of series) {
    for (const row of experimentRows(sr.id)) {
      if (row.ci) {
        maxRate = Math.max(maxRate, row.ci[1]);
      }
    }
  }
  maxRate = Math.ceil(maxRate * 10) / 10;
  function x(n) {
    return left + (W - left - right) * (n + 0.5) / (maxN + 1);
  }
  function y(rate) {
    return top + (H - top - bottom) * (1 - rate / maxRate);
  }
  for (let r = 0; r <= maxRate + 1e-9; r += 0.1) {
    svgEl('line', { x1: left, x2: W - right, y1: y(r), y2: y(r), stroke: '#E3E6EA' }, svg);
    const t = svgEl('text', { x: left - 8, y: y(r) + 4, 'text-anchor': 'end', 'font-size': 11, fill: '#4A525D' }, svg);
    t.textContent = Math.round(r * 100) + '%';
  }
  svgEl('line', { x1: left, x2: W - right, y1: y(0.25), y2: y(0.25), stroke: '#8A929C', 'stroke-dasharray': '5 4' }, svg);
  const chance = svgEl('text', { x: left + 6, y: y(0.25) - 5, 'text-anchor': 'start', 'font-size': 10.5, fill: '#4A525D' }, svg);
  chance.textContent = 'chance (25%)';
  for (let n = 0; n <= maxN; n++) {
    const t = svgEl('text', { x: x(n), y: H - bottom + 18, 'text-anchor': 'middle', 'font-size': 12, fill: '#15181D' }, svg);
    t.textContent = 'N = ' + n;
  }
  let any = false;
  series.forEach(function (sr, si) {
    const rows = experimentRows(sr.id);
    const pts = [];
    for (const row of rows) {
      const n = parseInt(String(row.id).replace('N', ''), 10);
      if (Number.isNaN(n) || row.winRate === undefined) {
        continue;
      }
      any = true;
      const off = (si - 0.5) * 10;
      pts.push([x(n) + off, y(row.winRate)]);
      svgEl('line', { x1: x(n) + off, x2: x(n) + off, y1: y(row.ci[0]), y2: y(row.ci[1]), stroke: sr.color, 'stroke-width': 1.6 }, svg);
      svgEl('circle', { cx: x(n) + off, cy: y(row.winRate), r: 4.5, fill: sr.color }, svg);
      if (si === 0 && row.msPerMove !== null && row.msPerMove !== undefined) {
        const t = svgEl('text', { x: x(n), y: H - bottom + 34, 'text-anchor': 'middle', 'font-size': 10.5, fill: '#4A525D' }, svg);
        t.textContent = (row.msPerMove >= 1000 ? (row.msPerMove / 1000).toFixed(1) + ' s' : Math.round(row.msPerMove) + ' ms') + '/move';
      }
    }
    if (pts.length > 1) {
      svgEl('polyline', { points: pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '), fill: 'none', stroke: sr.color, 'stroke-width': 2 }, svg);
    }
    const lx = left + si * 220;
    svgEl('rect', { x: lx, y: H - 14, width: 10, height: 10, fill: sr.color }, svg);
    const lt = svgEl('text', { x: lx + 15, y: H - 5, 'font-size': 11.5, fill: '#15181D' }, svg);
    lt.textContent = sr.label;
  });
  $('expHeadlineNote').textContent = any ? 'One MPC agent (scenario dice, max^n) against three opponents; paired seeds, seat rotation, 95% Wilson intervals. Time per move under each point.' : 'No pre-run results are bundled in this file yet.';
}

const EXP_COLUMNS = [
  { key: 'label', title: 'Configuration', render: function (r) { return r.label; } },
  { key: 'games', title: 'Games', render: function (r) { return r.games; } },
  { key: 'winRate', title: 'Win rate [95% CI]', render: function (r) { return pct(r.winRate) + ' [' + pct(r.ci[0]) + ', ' + pct(r.ci[1]) + ']'; } },
  { key: 'seatWinRates', title: 'Win rate by seat 1-4', render: function (r) { return r.seatWinRates.map(function (x) { return x === null ? '-' : Math.round(100 * x) + '%'; }).join(' / '); } },
  { key: 'meanVP', title: 'Mean VP at end', render: function (r) { return fmt(r.meanVP, 2); } },
  { key: 'meanTurnsToWin', title: 'Turns to win', render: function (r) { return fmt(r.meanTurnsToWin, 1); } },
  { key: 'msPerMove', title: 'ms / move', render: function (r) { return fmt(r.msPerMove, 0); } },
  { key: 'tradesPerGame', title: 'Trades / game', render: function (r) { return fmt(r.tradesPerGame, 1); } },
  { key: 'acceptShare', title: 'Offers accepted', render: function (r) { return pct(r.acceptShare); } },
  { key: 'leaderRefusalsPerGame', title: 'Leader refused / game', render: function (r) { return fmt(r.leaderRefusalsPerGame, 1); } },
  { key: 'agreementWithExact', title: 'Agrees with exact', render: function (r) { return pct(r.agreementWithExact); } },
  { key: 'agreementWithFull', title: 'Agrees with full set', render: function (r) { return pct(r.agreementWithFull); } },
  { key: 'agentChoiceChangedShare', title: 'Agent choice changed', render: function (r) { return pct(r.agentChoiceChangedShare); } },
  { key: 'meanValueLost', title: 'Value lost', render: function (r) { return fmt(r.meanValueLost, 3); } },
  { key: 'msPerDecision', title: 'ms / decision', render: function (r) { return fmt(r.msPerDecision, 0); } }
];

function renderExperimentTable() {
  const id = $('expPick').value;
  const exp = RESULTS && RESULTS.experiments ? RESULTS.experiments[id] : null;
  const table = $('expTable');
  table.innerHTML = '';
  if (!exp) {
    return;
  }
  $('expConcept').textContent = exp.title + ' — ' + exp.concept;
  const cols = EXP_COLUMNS.filter(function (c) {
    return exp.rows.some(function (r) { return r[c.key] !== undefined && r[c.key] !== null; });
  });
  table.appendChild(el('tr', {}, cols.map(function (c) { return el('th', { text: c.title }); })));
  for (const row of exp.rows) {
    table.appendChild(el('tr', {}, cols.map(function (c) {
      let text = '-';
      try {
        text = row[c.key] === undefined || row[c.key] === null ? '-' : String(c.render(row));
      } catch (err) {
        text = '-';
      }
      return el('td', { class: c.key === 'label' ? '' : 'mono', text: text });
    })));
  }
}

function setupExperiments() {
  const sel = $('expPick');
  sel.innerHTML = '';
  const exps = RESULTS && RESULTS.experiments ? RESULTS.experiments : {};
  const order = ['E2a', 'E2b', 'E1', 'E3', 'E4', 'E4d', 'E5', 'E5d', 'E6', 'E7', 'E9', 'E8'];
  const ids = Object.keys(exps).sort(function (a, b) {
    return (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b));
  });
  for (const id of ids) {
    sel.appendChild(el('option', { value: id, text: id + ': ' + exps[id].title }));
  }
  sel.onchange = renderExperimentTable;
  drawHeadlineChart();
  renderExperimentTable();
  $('sweepStart').onclick = startSweep;
  $('sweepStop').onclick = stopSweep;
}

let sweepWorker = null;

const WORKER_BODY = [
  'self.onmessage = function (msg) {',
  '  var C = self.Catan;',
  '  var job = msg.data;',
  '  for (var N = 0; N <= job.maxN; N++) {',
  '    var wins = 0, games = 0, ms = 0, moves = 0;',
  '    for (var g = 0; g < job.games; g++) {',
  '      var seat = g % 4;',
  '      var seed = job.seedBase + Math.floor(g / 4);',
  '      var policies = [];',
  '      for (var p = 0; p < 4; p++) {',
  '        if (p === seat) {',
  '          var agent = C.makePolicy({ type: "mpc", N: N, dice: "scenario", K: 8 });',
  '          (function (pol) { var orig = pol.chooseTurn; pol.chooseTurn = function (s, game) { var t = Date.now(); var r = orig.call(pol, s, game); ms += Date.now() - t; moves += 1; return r; }; })(agent);',
  '          policies.push(agent);',
  '        } else { policies.push(C.makeBaselinePolicy()); }',
  '      }',
  '      var result = C.playGame({ seed: seed, policies: policies, trading: false });',
  '      games += 1;',
  '      if (result.winner === seat) { wins += 1; }',
  '      self.postMessage({ type: "progress", N: N, games: games, wins: wins, msPerMove: moves ? ms / moves : 0 });',
  '    }',
  '  }',
  '  self.postMessage({ type: "done" });',
  '};'
].join('\n');

function renderSweepRows(rows, games, total) {
  let done = 0;
  for (const key in rows) {
    done += rows[key].games;
  }
  $('sweepBar').style.width = (100 * done / total).toFixed(0) + '%';
  const table = $('sweepTable');
  table.innerHTML = '';
  table.appendChild(el('tr', {}, ['N', 'Games', 'Win rate', 'ms / move'].map(function (h) { return el('th', { text: h }); })));
  for (const key in rows) {
    const r = rows[key];
    table.appendChild(el('tr', {}, [el('td', { class: 'mono', text: key }), el('td', { class: 'mono', text: String(r.games) }), el('td', { class: 'mono', text: pct(r.wins / r.games) }), el('td', { class: 'mono', text: fmt(r.msPerMove, 0) })]));
  }
}

let sweepInline = null;

// Fallback when Web Workers are unavailable (for example in some sandboxed iframes):
// play the same games on the main thread, one game per timer tick.
function runSweepInline(job, rows, total) {
  const state = { N: 0, g: 0, wins: 0, ms: 0, moves: 0, stopped: false };
  sweepInline = state;
  function next() {
    if (state.stopped) {
      return;
    }
    if (state.N > job.maxN) {
      $('sweepStatus').textContent = 'Done (ran on the main thread). Small samples: read the intervals, not the point estimates.';
      sweepInline = null;
      return;
    }
    const seat = state.g % 4;
    const policies = [];
    for (let p = 0; p < 4; p++) {
      if (p === seat) {
        const agent = C.makePolicy({ type: 'mpc', N: state.N, dice: 'scenario', K: 8 });
        const orig = agent.chooseTurn;
        agent.chooseTurn = function (s, game) {
          const t = Date.now();
          const r = orig.call(agent, s, game);
          state.ms += Date.now() - t;
          state.moves += 1;
          return r;
        };
        policies.push(agent);
      } else {
        policies.push(C.makeBaselinePolicy());
      }
    }
    const result = C.playGame({ seed: job.seedBase + Math.floor(state.g / 4), policies: policies, trading: false });
    state.g += 1;
    if (result.winner === seat) {
      state.wins += 1;
    }
    rows[state.N] = { N: state.N, games: state.g, wins: state.wins, msPerMove: state.moves ? state.ms / state.moves : 0 };
    renderSweepRows(rows, job.games, total);
    $('sweepStatus').textContent = 'N=' + state.N + ': ' + state.g + ' / ' + job.games + ' games (main thread)';
    if (state.g >= job.games) {
      state.N += 1;
      state.g = 0;
      state.wins = 0;
      state.ms = 0;
      state.moves = 0;
    }
    setTimeout(next, 0);
  }
  next();
}

function startSweep() {
  stopSweep();
  const games = Math.max(4, Math.round((parseInt($('sweepGames').value, 10) || 16) / 4) * 4);
  const maxN = parseInt($('sweepMaxN').value, 10);
  const job = { games: games, maxN: maxN, seedBase: 500000 + (parseInt($('seed').value, 10) || 1) * 1000 };
  const rows = {};
  const total = games * (maxN + 1);
  $('sweepTable').innerHTML = '';
  $('sweepBar').style.width = '0%';
  let gotMessage = false;
  try {
    const source = $('core-source').textContent + '\n' + WORKER_BODY;
    const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
    sweepWorker = new Worker(url);
  } catch (err) {
    sweepWorker = null;
  }
  if (!sweepWorker) {
    runSweepInline(job, rows, total);
    return;
  }
  sweepWorker.onmessage = function (msg) {
    gotMessage = true;
    const m = msg.data;
    if (m.type === 'done') {
      $('sweepStatus').textContent = 'Done. Small samples: read the intervals, not the point estimates.';
      sweepWorker.terminate();
      sweepWorker = null;
      return;
    }
    rows[m.N] = m;
    renderSweepRows(rows, games, total);
    $('sweepStatus').textContent = 'N=' + m.N + ': ' + m.games + ' / ' + games + ' games (Web Worker)';
  };
  sweepWorker.onerror = function () {
    if (!gotMessage) {
      sweepWorker.terminate();
      sweepWorker = null;
      runSweepInline(job, rows, total);
    }
  };
  sweepWorker.postMessage(job);
  $('sweepStatus').textContent = 'Running in a Web Worker...';
}

function stopSweep() {
  if (sweepInline) {
    sweepInline.stopped = true;
    sweepInline = null;
    $('sweepStatus').textContent = 'Stopped.';
  }
  if (sweepWorker) {
    sweepWorker.terminate();
    sweepWorker = null;
    $('sweepStatus').textContent = 'Stopped.';
  }
}

// ===================================================================
// tabs, seed, settings
// ===================================================================

let currentTab = 'play';

function showTab(name) {
  currentTab = name;
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-tab') === name);
  });
  document.querySelectorAll('.tab').forEach(function (t) {
    t.classList.toggle('active', t.id === 'tab-' + name);
  });
  if (name === 'watch' && watch.game) {
    renderWatch();
  }
  if (name === 'mpc') {
    $('mpcGame').value = lastGameTab;
    refreshDecisionList();
  }
  if (name === 'trades') {
    $('tradeGame').value = lastGameTab;
    refreshTradeRounds();
  }
  if (name === 'placement') {
    renderPlacement();
  }
  if (name === 'play' || name === 'watch') {
    lastGameTab = name;
  }
}

let lastGameTab = 'watch';

function startGames(seed) {
  $('seed').value = seed;
  placement.draft = null;
  newPlayGame(seed);
  newWatchGame(seed);
  if (currentTab === 'placement') {
    renderPlacement();
  }
}

function init() {
  buildSeatFields();
  setupPlayControls();
  setupWatchControls();
  setupExperiments();
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.onclick = function () { showTab(b.getAttribute('data-tab')); };
  });
  $('newBoard').onclick = function () {
    startGames(1 + Math.floor(Math.random() * 99999));
  };
  $('replaySeed').onclick = function () {
    startGames(parseInt($('seed').value, 10) || 1);
  };
  $('openSettings').onclick = function () { $('drawer').hidden = false; };
  $('closeSettings').onclick = function () { $('drawer').hidden = true; };
  $('applySettings').onclick = function () {
    readSettings();
    $('drawer').hidden = true;
    startGames(parseInt($('seed').value, 10) || 1);
  };
  $('mpcGame').onchange = refreshDecisionList;
  $('mpcDecision').onchange = renderDecision;
  $('mpcRerun').onclick = rerunDecision;
  $('tradeGame').onchange = refreshTradeRounds;
  $('tradeRound').onchange = renderTradeRound;
  $('tradeShowAll').onchange = renderTradeRound;
  $('heatScore').onclick = function () { placement.mode = 'score'; renderPlacement(); };
  $('heatPips').onclick = function () { placement.mode = 'pips'; renderPlacement(); };
  $('runDraft').onclick = function () {
    $('draftMeta').textContent = 'Running...';
    setTimeout(runDrafts, 30);
  };
  startGames(1);
}

init();
})();
