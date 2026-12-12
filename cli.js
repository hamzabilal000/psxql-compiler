#!/usr/bin/env node
/*
 * PSXQL command-line compiler
 *   node cli.js <file.psxq>            compile and run
 *   node cli.js <file.psxq> --tokens   also print the token table
 *   node cli.js <file.psxq> --tac      also print three-address code
 */
const fs = require('fs');
const PSXQL = require('./tools/load');

const file = process.argv[2];
if (!file) {
  console.log('Usage: node cli.js <file.psxq> [--tokens] [--tac]');
  process.exit(1);
}
const flags = process.argv.slice(3);
const result = PSXQL.compile(fs.readFileSync(file, 'utf8'));

for (const name of PSXQL.PHASES) {
  const p = result.phases[name];
  const mark = !p ? '-' : p.ok ? 'OK' : 'FAILED';
  console.log(`${PSXQL.PHASE_TITLES[name].padEnd(20)} ${mark}`);
}
console.log('');

if (flags.includes('--tokens') && result.phases.lexical) {
  for (const t of result.phases.lexical.tokens) {
    console.log(`${String(t.line + ':' + t.col).padEnd(7)} ${t.category.padEnd(11)} ${t.lexeme}`);
  }
  console.log('');
}
if (flags.includes('--tac') && result.phases.icg) {
  console.log(result.phases.icg.text + '\n');
}

for (const w of result.warnings) console.log(String(w));
for (const e of result.errors) console.log(String(e));

const exec = result.phases.execution;
if (exec) {
  for (const o of exec.output) {
    if (o.kind === 'print') { console.log(o.text); continue; }
    console.log(`\n[FIND at line ${o.line}] ${o.rows.length} stock(s)`);
    console.log(o.columns.join(' | '));
    for (const r of o.rows) console.log(r.map(PSXQL.valueToText).join(' | '));
  }
}
process.exit(result.success ? 0 : 1);
