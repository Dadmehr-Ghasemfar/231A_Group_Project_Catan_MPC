const C = require(require("path").resolve(process.env.ENGINE || './catan_core.js'));
function parse(spec) {
  const parts = spec.split(':');
  const o = { dice: 'scenario' };
  if (parts[0] === 'base') o.type = 'baseline';
  else if (parts[0] === 'greedy') o.type = 'greedy';
  else { o.type = 'mpc'; o.N = parseInt(parts[0].slice(3)); }
  for (const f of parts.slice(1)) {
    if (f === 'place') o.placement = 'mpc';
    else if (f === 'par') o.oppModel = 'paranoid';
    else if (f === 'nom') o.dice = 'nominal';
    else if (f[0] === 'K') o.K = parseInt(f.slice(1));
    else if (f[0] === 'M') o.M = parseInt(f.slice(1));
    else if (f[0] === 'D') o.setupDepth = parseInt(f.slice(1));
  }
  return C.makePolicy(o);
}
const seed = parseInt(process.argv[2]);
const policies = process.argv.slice(3).map(parse);
const r = C.playGame({ seed: seed, policies: policies, trading: false, nP: policies.length });
console.log([r.winner, r.turns].concat(r.vp).join(' '));
