// Concatenates src/*.js into catan_core.js (one plain file, no DOM access).
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, 'src');
const files = fs.readdirSync(dir).filter(function (f) { return f.endsWith('.js'); }).sort();
let body = '';
for (const f of files) {
  body += '\n// ----- ' + f + ' -----\n' + fs.readFileSync(path.join(dir, f), 'utf8');
}
const exportNames = fs.readFileSync(path.join(__dirname, 'exports.txt'), 'utf8').split(/\s+/).filter(Boolean);
const out = '// catan_core.js: engine, policies and MPC solver for 4-player Catan (ME C231A / EE C220B).\n' +
  '// Generated from src/ by build.js. No DOM access; runs in node, the browser and web workers.\n' +
  '(function (root) {\n"use strict";\n' + body +
  '\nconst Catan = {\n' + exportNames.map(function (n) { return '  ' + n + ': ' + n; }).join(',\n') + '\n};\n' +
  'if (typeof module !== "undefined" && module.exports) {\n  module.exports = Catan;\n} else {\n  root.Catan = Catan;\n}\n' +
  '})(typeof self !== "undefined" ? self : this);\n';
fs.writeFileSync(path.join(__dirname, 'catan_core.js'), out);
console.log('catan_core.js', out.split('\n').length, 'lines');
