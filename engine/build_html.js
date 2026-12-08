// Builds catan.html: the GUI template with catan_core.js, gui/app.js and results.json inlined.
const fs = require('fs');
const path = require('path');
const root = __dirname;
let html = fs.readFileSync(path.join(root, 'gui', 'template.html'), 'utf8');
const core = fs.readFileSync(path.join(root, 'catan_core.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'gui', 'app.js'), 'utf8');
const resultsFile = path.join(root, 'results.json');
const results = fs.existsSync(resultsFile) ? fs.readFileSync(resultsFile, 'utf8') : '{"meta":{},"experiments":{}}';
for (const [name, text] of [['core', core], ['app', app], ['results', results]]) {
  if (text.indexOf('</script') >= 0) {
    throw new Error(name + ' contains a closing script tag');
  }
}
html = html.replace('/*CORE*/', function () { return core; });
html = html.replace('/*RESULTS*/', function () { return results.trim(); });
html = html.replace('/*APP*/', function () { return app; });
fs.writeFileSync(path.join(root, 'catan.html'), html);
console.log('catan.html', Math.round(html.length / 1024) + ' KB');
