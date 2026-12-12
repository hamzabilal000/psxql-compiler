/*
 * PSXQL test runner:  node tests/run-tests.js
 * Compiles every program in /examples and checks the result against
 * the "// expect:" line at the top of the file:
 *   // expect: ok
 *   // expect: error <phase> "<text that must appear in an error>"
 */
const fs = require('fs');
const path = require('path');
const PSXQL = require('../tools/load');

const dir = path.join(__dirname, '..', 'examples');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.psxq')).sort();
let passed = 0;

for (const file of files) {
  const source = fs.readFileSync(path.join(dir, file), 'utf8');
  const m = source.match(/^\/\/ expect: (ok|error (\w+)(?: "(.*)")?)/);
  if (!m) { console.log(`SKIP  ${file} (no expect line)`); continue; }
  const result = PSXQL.compile(source);
  let ok;
  let detail;
  if (m[1] === 'ok') {
    ok = result.success;
    detail = ok ? `${result.phases.icg.quads.length} TAC instructions, ${result.phases.execution.output.length} output blocks`
      : result.errors.map(String).join('\n      ');
  } else {
    const phase = m[2];
    const text = m[3];
    ok = !result.success && result.stoppedAt === phase &&
      (!text || result.errors.some((e) => (e.message + ' ' + e.hint).includes(text)));
    detail = `stopped at ${result.stoppedAt} with ${result.errors.length} error(s)`;
  }
  if (ok) passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${file.padEnd(28)} ${detail}`);
}
console.log(`\n${passed}/${files.length} tests passed`);
process.exit(passed === files.length ? 0 : 1);
