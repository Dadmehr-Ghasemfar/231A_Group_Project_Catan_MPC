// Minimal test harness: test(name, fn), assertions, report().
let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  const start = Date.now();
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name + '  (' + (Date.now() - start) + ' ms)');
  } catch (err) {
    failed += 1;
    failures.push(name);
    console.log('  FAIL ' + name + '\n       ' + (err && err.stack ? err.stack.split('\n').slice(0, 3).join('\n       ') : err));
  }
}

function ok(condition, message) {
  if (!condition) {
    throw new Error('assertion failed: ' + (message || ''));
  }
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error('expected ' + expected + ', got ' + actual + (message ? ' (' + message + ')' : ''));
  }
}

function near(actual, expected, tol, message) {
  if (Math.abs(actual - expected) > tol) {
    throw new Error('expected ~' + expected + ', got ' + actual + (message ? ' (' + message + ')' : ''));
  }
}

function deepEq(actual, expected, message) {
  const a = JSON.stringify(Array.from(actual));
  const b = JSON.stringify(Array.from(expected));
  if (a !== b) {
    throw new Error('expected ' + b + ', got ' + a + (message ? ' (' + message + ')' : ''));
  }
}

function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed > 0) {
    console.log('failed: ' + failures.join('; '));
    process.exitCode = 1;
  }
  return failed === 0;
}

module.exports = { test: test, ok: ok, eq: eq, near: near, deepEq: deepEq, report: report };
