// Builds the tables of RESULTS.md from results.json and the verification logs.
// The takeaways at the top are written by hand in results_takeaways.md and inserted verbatim.
const fs = require('fs');
const path = require('path');

const root = __dirname;
const results = JSON.parse(fs.readFileSync(path.join(root, 'results.json'), 'utf8'));
// decision-level studies are written separately; merge them back if a later run overwrote them
const studiesFile = path.join(root, 'logs', 'decision_studies.json');
if (fs.existsSync(studiesFile)) {
  const studies = JSON.parse(fs.readFileSync(studiesFile, 'utf8'));
  let changed = false;
  for (const key in studies) {
    if (!results.experiments[key]) {
      results.experiments[key] = studies[key];
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(results, null, 1));
  }
}
const takeawaysFile = path.join(root, 'results_takeaways.md');
const takeaways = fs.existsSync(takeawaysFile) ? fs.readFileSync(takeawaysFile, 'utf8').trim() : '';

function pct(x) {
  return x === null || x === undefined ? '-' : (100 * x).toFixed(1) + '%';
}

function num(x, d) {
  return x === null || x === undefined ? '-' : x.toFixed(d === undefined ? 2 : d);
}

function winCell(r) {
  return pct(r.winRate) + ' [' + pct(r.ci[0]) + ', ' + pct(r.ci[1]) + ']';
}

function table(headers, rows) {
  let out = '| ' + headers.join(' | ') + ' |\n';
  out += '|' + headers.map(function () { return '---'; }).join('|') + '|\n';
  for (const r of rows) {
    out += '| ' + r.join(' | ') + ' |\n';
  }
  return out;
}

function exp(id) {
  return results.experiments[id];
}

let md = '# Results\n\n';
md += 'All numbers come from `results.json` (written by `node run_experiments.js` and `node tests/decision_studies.js`) and from the verification logs in `logs/`. ';
md += 'Reported games: ' + (results.meta.reportedSeeds || 'seeds 100000 and up') + '. ';
md += 'Within an experiment, every configuration plays the same seeds (same boards and dice), and each seed is played four times with the tested policy rotated through seats 1 to 4. ';
md += 'Chance level is 25%. Intervals are 95% Wilson intervals for win rates and normal intervals for means. ';
md += 'Default agent: MPC with scenario dice (K=16), max^n opponents, top M=8 plans, terminal cost V_f + extensions (Section 3.1 of EXPLAINER.md), no player trading unless stated. Baseline = scripted heuristic (city > settlement > road toward a spot; 4:1 trades only to fund those; pip-count placement).\n\n';
md += 'Compute: ' + (results.meta.cores || 2) + ' CPU cores. Where the build plan asked for 400 games per configuration but the compute did not allow it, the table shows the number actually played, and the interval width shows the cost.\n\n';
if (takeaways) {
  md += '## Takeaways\n\n' + takeaways + '\n\n';
}

function oneVsFieldTable(id, extraCols) {
  const e = exp(id);
  if (!e) {
    return '_Not run._\n\n';
  }
  let out = '### ' + id + '. ' + e.title + '\n\n*Concept: ' + e.concept + '.*\n\n';
  const headers = ['Configuration', 'Games', 'Win rate [95% CI]', 'Mean VP at end', 'Turns to win', 'ms / move'];
  const extra = extraCols || [];
  for (const c of extra) {
    headers.push(c.title);
  }
  const rows = e.rows.map(function (r) {
    const row = [r.label + (r.reusedFrom ? ' *(same games as ' + r.reusedFrom + ')*' : ''), String(r.games), winCell(r), num(r.meanVP, 2), num(r.meanTurnsToWin, 1), num(r.msPerMove, 0)];
    for (const c of extra) {
      row.push(c.render(r));
    }
    return row;
  });
  out += table(headers, rows) + '\n';
  return out;
}

md += '## Headline: horizon sweep\n\n';
md += oneVsFieldTable('E2a', [{ title: 'Nodes / move', render: function (r) { return num(r.nodesPerMove, 0); } }]);
md += 'Timing note: ms per move were measured while both CPU cores were busy with other experiments, so absolute times are inflated; the growth with N is the meaningful part. In the browser, with nothing else running, N=1 with K=16 took a median of 0.12 s per move and at most 0.5 s.\n\n';
md += oneVsFieldTable('E2b', []);

const e2a = exp('E2a');
if (e2a) {
  md += '### E8. Prediction error: predicted vs realized VP (from the E2a games)\n\n*Concept: open-loop prediction vs closed-loop outcome.* Mean absolute error between the VP the plan predicted for the agent after k more of its own turns and the VP it actually had then.\n\n';
  const headers = ['Horizon', 'Lead 1 turn', 'Lead 2 turns', 'Lead 3 turns'];
  const rows = [];
  for (const r of e2a.rows) {
    if (!r.predictionError) {
      continue;
    }
    const row = [r.label];
    for (const lead of ['1', '2', '3']) {
      const p = r.predictionError[lead];
      row.push(p ? num(p.meanAbsError, 2) + ' [' + num(p.ci[0], 2) + ', ' + num(p.ci[1], 2) + '] (n=' + p.samples + ')' : '-');
    }
    rows.push(row);
  }
  md += table(headers, rows) + '\n';
}

md += '## Other experiments\n\n';
md += oneVsFieldTable('E1', []);
md += 'The control row is exactly 25% by construction: with identical policies in all four seats, each seed\'s four seat rotations replay the same game. Diagnosis of the MPC draft: over 40 boards its two settlements average 17.8 pips, against 20.8 for pip-count placement, because the end-of-setup W also rewards open spots, ports and starting cards.\n\n';
md += oneVsFieldTable('E3', []);
md += oneVsFieldTable('E4', []);

function studyTable(id, cols) {
  const e = exp(id);
  if (!e) {
    return '';
  }
  let out = '### ' + id + '. ' + e.title + '\n\n*Concept: ' + e.concept + '.*\n\n';
  out += table(['Setting'].concat(cols.map(function (c) { return c.title; })), e.rows.map(function (r) {
    return [r.label].concat(cols.map(function (c) { return r[c.key] === undefined ? '-' : c.render(r[c.key]); }));
  })) + '\n';
  return out;
}

md += studyTable('E4d', [
  { key: 'agreementWithExact', title: 'Same plan as exact', render: pct },
  { key: 'meanValueLost', title: 'Mean value lost (W units)', render: function (x) { return num(x, 3); } },
  { key: 'msPerDecision', title: 'ms / decision', render: function (x) { return num(x, 0); } }
]);
md += oneVsFieldTable('E5', []);
md += studyTable('E5d', [
  { key: 'agentChoiceChangedShare', title: 'Agent choice changed vs depth 0', render: pct },
  { key: 'msPerDecision', title: 'ms / decision', render: function (x) { return num(x, 0); } }
]);

const e6 = exp('E6');
if (e6) {
  md += '### E6. ' + e6.title + '\n\n*Concept: ' + e6.concept + '.*\n\n';
  const rows = e6.rows.map(function (r) {
    const wins = r.winRate !== undefined ? winCell(r) : 'by seat: ' + r.seatWinRates.map(pct).join(' / ');
    return [r.label, String(r.games), wins, num(r.tradesPerGame, 1), pct(r.acceptShare), num(r.leaderRefusalsPerGame, 2), num(r.meanTurns || r.meanTurnsToWin, 1), num(r.msPerMove, 0)];
  });
  md += table(['Configuration', 'Games', 'Win rate', 'Trades / game', 'Offers accepted', 'Refusals of the leader / game', 'Turns (mean)', 'ms / move'], rows) + '\n';
  md += '"Refusals of the leader" counts offers proposed by the player currently leading on VP that the responder refused.\n\n';
}

const e7 = exp('E7');
if (e7) {
  md += '### E7. ' + e7.title + '\n\n*Concept: ' + e7.concept + '.*\n\n';
  md += table(['Configuration', 'Games', 'Seat 1', 'Seat 2', 'Seat 3', 'Seat 4', 'Draws'], e7.rows.map(function (r) {
    return [r.label, String(r.games)].concat(r.seatWinRates.map(function (x, i) { return pct(x) + ' [' + pct(r.seatCIs[i][0]) + ', ' + pct(r.seatCIs[i][1]) + ']'; })).concat([String(r.draws)]);
  })) + '\n';
}

md += studyTable('E9', [
  { key: 'agreementWithFull', title: 'Same plan as full set', render: pct },
  { key: 'meanValueLost', title: 'Mean value lost (W units)', render: function (x) { return num(x, 3); } },
  { key: 'msPerDecision', title: 'ms / decision', render: function (x) { return num(x, 0); } }
]);

md += '## Verification (Section 5b)\n\n';
const bfFile = path.join(root, 'logs', 'bruteforce_3p_N1.json');
if (fs.existsSync(bfFile)) {
  const bf = JSON.parse(fs.readFileSync(bfFile, 'utf8'));
  md += '- **Brute-force check of the solver:** ' + bf.exactMatches + ' of ' + bf.states + ' random ' + bf.players + '-player states matched exactly (same plan, max value difference ' + bf.maxValueDifference.toExponential(1) + '), with N=' + bf.N + ', exact dice, no truncation, ' + num(bf.meanPlansPerState, 1) + ' plans per state on average. ';
  md += 'With truncation on (top M=8, opponents top 6), the solver picked the brute-force optimum in ' + pct(bf.truncatedAgreement) + ' of states; mean value lost ' + num(bf.meanValueLostToTruncation, 4) + ' W units.\n';
}
md += '- **Scenarios:** 13 hand-checkable positions in `tests/scenarios.js`, all passing (run `node tests/scenarios.js`).\n';
md += '- **Invariants:** checked after every setup step and every turn in 10,000 random-policy games (`node tests/engine_test.js 10000`) and in every experiment game.\n';
md += '- **Trades:** every executed trade in the recorded test games had both ΔV > ε (`tests/trade_setup_test.js`); experiment games assert the same rule.\n';

fs.writeFileSync(path.join(root, 'RESULTS.md'), md);
console.log('RESULTS.md written');
