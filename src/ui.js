/*
 * PSXQL Compiler - ui.js
 * --------------------------------------------------------------
 * The browser interface, organised in three steps:
 *   1. Your code   - editor with syntax colours and example programs
 *   2. Result      - program output, or a plain list of mistakes
 *   3. Phases      - the 6 compiler phases as stations on a line;
 *                    click one to see what that phase did
 */
(function () {
  'use strict';
  const P = window.PSXQL;
  const L = P.LANGUAGE;
  const $ = (id) => document.getElementById(id);

  const source = $('source');
  const highlight = $('highlight');
  const gutter = $('gutter');

  let result = null;      // last compile result
  let selected = 'lexical';
  let tacMode = 'tac';

  // Plain-language description of each phase
  const PHASE_INFO = {
    lexical: {
      name: 'Lexical Analysis', short: 'Finds the words',
      explain: 'The <b>lexer</b> reads your code letter by letter and cuts it into small pieces called <b>tokens</b>, like words in a sentence. Each token gets a type: keyword, identifier (name), operator, constant (value) or separator.'
    },
    syntax: {
      name: 'Syntax Analysis', short: 'Checks the grammar',
      explain: 'The <b>parser</b> checks that the tokens follow the grammar rules of PSXQL, the same way a teacher checks sentence grammar. It then builds a <b>parse tree</b> (AST) that shows how the parts of your code fit together.'
    },
    semantic: {
      name: 'Semantic Analysis', short: 'Checks the meaning',
      explain: 'This phase checks the <b>meaning</b> of your code: every variable must be declared before use, and types must match (for example, you cannot store text in a number variable). Every variable is recorded in the <b>symbol table</b> below.'
    },
    optimization: {
      name: 'Optimization', short: 'Simplifies the code',
      explain: 'The <b>optimizer</b> simplifies your code before it runs. For example, it calculates <code>2 * 250K</code> once (giving 500000) and removes code that can never run, like <code>IF (false) { ... }</code>.'
    },
    icg: {
      name: 'Intermediate Code', short: 'Makes small steps',
      explain: 'The tree is turned into <b>three-address code</b>: very small instructions with at most one operator each, like <code>t1 = pe &lt; 10</code>. <b>t1, t2</b> are temporary variables and <b>L1, L2</b> are labels to jump to.'
    },
    execution: {
      name: 'Execution', short: 'Runs the code',
      explain: 'A small <b>virtual machine</b> runs the three-address code one instruction at a time, on the sample stock data. The output you see in the <b>Result</b> box comes from here.'
    }
  };

  // ---------- small helpers ----------
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function fmt(v) {
    if (v === undefined || v === null) return '';
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return Math.abs(v) >= 10000 ? v.toLocaleString('en-US') : String(v);
      return (Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
    }
    return String(v);
  }

  function table(headers, rows, numCols) {
    const nums = numCols || [];
    return `<div class="scroll"><table><tr>${headers.map((h, i) => `<th class="${nums.includes(i) ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr>` +
      rows.map((r) => `<tr>${r.map((c, i) => `<td class="${nums.includes(i) ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('') +
      '</table></div>';
  }

  // ---------- editor colouring ----------
  const WORD_RE = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?)|(\b\d+(?:\.\d+)?[kKmMbB]?\b)|([A-Za-z_][A-Za-z0-9_]*)(?=(\s*\())?|(==|!=|<=|>=|[+\-*/%=<>])/g;

  function colour(text) {
    let out = '';
    let last = 0;
    text.replace(WORD_RE, (m, com, str, num, word, call, op, offset) => {
      out += esc(text.slice(last, offset));
      last = offset + m.length;
      let cls = '';
      if (com) cls = 'hl-com';
      else if (str) cls = 'hl-str';
      else if (num) cls = 'hl-num';
      else if (op) cls = 'hl-op';
      else if (word) {
        const w = word.toLowerCase();
        if (L.keywords.includes(w) || L.wordOperators.includes(w)) cls = 'hl-kw';
        else if (L.booleans.includes(w)) cls = 'hl-bool';
        else if (call && L.functions[word]) cls = 'hl-fn';
        else if (L.fields[word] !== undefined) cls = 'hl-field';
      }
      out += cls ? `<span class="${cls}">${esc(m)}</span>` : esc(m);
      return m;
    });
    return out + esc(text.slice(last)) + '\n\n';
  }

  function refreshEditor() {
    highlight.innerHTML = colour(source.value);
    const bad = new Set(result ? result.errors.map((e) => e.line) : []);
    const n = source.value.split('\n').length;
    let g = '';
    for (let i = 1; i <= n; i++) g += bad.has(i) ? `<span class="err">${i}</span>\n` : `${i}\n`;
    gutter.innerHTML = g + '\n';
    syncScroll();
  }

  function syncScroll() {
    highlight.scrollTop = source.scrollTop;
    highlight.scrollLeft = source.scrollLeft;
    gutter.scrollTop = source.scrollTop;
  }

  function goToLine(line) {
    const lines = source.value.split('\n');
    let start = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
    source.focus();
    source.setSelectionRange(start, start + (lines[line - 1] || '').length);
    const lh = parseFloat(getComputedStyle(source).lineHeight) || 23;
    source.scrollTop = Math.max(0, (line - 4) * lh);
    syncScroll();
    source.closest('.card').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- run ----------
  function run() {
    result = P.compile(source.value);
    selected = result.success ? selected : result.stoppedAt;
    refreshEditor();
    renderResult();
    renderLine();
    renderPhase();
  }

  // ---------- step 2: result ----------
  function renderResult() {
    const r = result;
    let html = '';
    if (r.success) {
      html += `<div class="banner ok"><div class="big">&#10003;</div><div><b>Your program ran without any mistakes</b>
        <span>All 6 phases passed. The output is below.</span></div></div>`;
      html += outputHtml(r.phases.execution.output);
    } else {
      const n = r.errors.length;
      const phaseNo = P.PHASES.indexOf(r.stoppedAt) + 1;
      html += `<div class="banner bad"><div class="big">!</div><div><b>Found ${n} mistake${n === 1 ? '' : 's'}. Fix ${n === 1 ? 'it' : 'them'} and press Run again.</b>
        <span>The compiler stopped at Phase ${phaseNo}: ${PHASE_INFO[r.stoppedAt].name}. Click a mistake to jump to its line.</span></div></div>`;
      html += r.errors.map((e) => mistake(e, false)).join('');
      if (r.phases.execution && r.phases.execution.output.length) {
        html += '<div class="sub-title">Output before the error</div>' + outputHtml(r.phases.execution.output);
      }
    }
    if (r.warnings.length) {
      html += '<div class="sub-title">Warnings (these do not stop the program)</div>' + r.warnings.map((w) => mistake(w, true)).join('');
    }
    $('result').innerHTML = html;
  }

  function mistake(e, isWarning) {
    return `<button type="button" class="mistake ${isWarning ? 'warn' : ''}" data-line="${e.line}">
      <span class="ln">Line ${e.line}</span><span class="msg">${esc(e.message)}</span>
      ${e.hint ? `<span class="fix">How to fix: ${esc(e.hint)}</span>` : ''}</button>`;
  }

  function outputHtml(output) {
    if (!output.length) return '<div class="empty">The program ran but printed nothing. Use PRINT or FIND to show results.</div>';
    let html = '';
    let prints = [];
    const flush = () => {
      if (prints.length) html += `<div><div class="sub-title">Printed messages</div><div class="printed" style="margin-top:10px">${prints.map((p) => esc(p.text)).join('\n')}</div></div>`;
      prints = [];
    };
    output.forEach((o) => {
      if (o.kind === 'print') { prints.push(o); return; }
      flush();
      html += `<div class="query"><header><span>FIND query on line ${o.line}</span><span><b>${o.rows.length}</b> stock${o.rows.length === 1 ? '' : 's'} found</span></header>`;
      if (!o.rows.length) { html += '<div class="empty">No stocks matched this query.</div></div>'; return; }
      const nums = o.columns.map((c, i) => (typeof o.rows[0][i] === 'number' ? i : -1)).filter((i) => i >= 0);
      html += table(o.columns, o.rows.map((row) => row.map((v) => esc(fmt(v)))), nums) + '</div>';
    });
    flush();
    return html;
  }

  // ---------- step 3: line of phases ----------
  function renderLine() {
    $('line').innerHTML = P.PHASES.map((name, i) => {
      const p = result.phases[name];
      const state = !p ? 'skip' : p.ok ? 'ok' : 'bad';
      const mark = state === 'ok' ? '&#10003;' : state === 'bad' ? '!' : i + 1;
      return `<button type="button" role="tab" class="station ${state} ${name === selected ? 'sel' : ''}" data-phase="${name}" aria-selected="${name === selected}">
        <span class="dot">${mark}</span><span class="name">${i + 1}. ${PHASE_INFO[name].name}</span><span class="what">${PHASE_INFO[name].short}</span></button>`;
    }).join('');
  }

  function renderPhase() {
    const info = PHASE_INFO[selected];
    const p = result.phases[selected];
    let html = `<h3>Phase ${P.PHASES.indexOf(selected) + 1}: ${info.name}</h3><p class="explain">${info.explain}</p>`;
    if (!p) {
      html += `<div class="not-run">This phase did not run, because the compiler stopped earlier at <b>${PHASE_INFO[result.stoppedAt].name}</b>. Fix the mistakes shown in the Result box first.</div>`;
    } else {
      const views = { lexical: viewTokens, syntax: viewTree, semantic: viewSymbols, optimization: viewOptimization, icg: viewTAC, execution: viewExecution };
      html += views[selected](p);
    }
    $('phaseView').innerHTML = html;
  }

  function failedNote(p) {
    return p.ok ? '' : `<div class="not-run" style="margin-bottom:14px">This phase found ${p.errors.length} mistake(s). They are listed in the Result box.</div>`;
  }

  function viewTokens(p) {
    const tokens = p.tokens.filter((t) => t.category !== 'EOF');
    const cats = ['KEYWORD', 'IDENTIFIER', 'OPERATOR', 'CONSTANT', 'SEPARATOR'];
    const names = { KEYWORD: 'Keywords', IDENTIFIER: 'Identifiers', OPERATOR: 'Operators', CONSTANT: 'Constants', SEPARATOR: 'Separators' };
    const count = (c) => tokens.filter((t) => t.category === c).length;
    return failedNote(p) +
      `<div class="chips"><div class="chip"><b>${tokens.length}</b>Total tokens</div>${cats.map((c) => `<div class="chip"><b>${count(c)}</b>${names[c]}</div>`).join('')}</div>` +
      table(['Line', 'Token', 'Type'],
        tokens.map((t) => [t.line, `<span class="code">${esc(t.lexeme)}</span>`, `<span class="cat cat-${t.category}">${t.category}</span>`]), [0]);
  }

  function viewTree(p) {
    if (!p.ok) return failedNote(p) + '<p class="muted">No tree could be built because the grammar is wrong somewhere.</p>';
    return '<p class="muted" style="margin-top:0">Read it from top to bottom. Each branch is a part of your code. The word after the colon is the data type found in Phase 3. Click a line to fold it.</p>' +
      `<ul class="tree">${node(p.ast, '')}</ul>`;
  }

  function lbl(kind, value, type, role) {
    return `${role ? `<span class="n-role">${esc(role)}: </span>` : ''}<span class="n-kind">${kind}</span>${value !== '' ? ' ' + esc(value) : ''}${type && type !== 'error' ? ` <span class="n-type">: ${type}</span>` : ''}`;
  }

  function branch(head, kids) {
    const k = kids.filter(Boolean);
    return k.length ? `<li><details open><summary>${head}</summary><ul>${k.join('')}</ul></details></li>` : `<li>${head}</li>`;
  }

  function node(n, role) {
    if (!n) return '';
    switch (n.kind) {
      case 'Program': return branch(lbl('Program', '', '', role), n.body.map((s) => node(s, '')));
      case 'VarDecl': return branch(lbl('Declare', `${n.varType} ${n.name}`, '', role), [node(n.init, 'value')]);
      case 'Assign': return branch(lbl('Assign', n.name, '', role), [node(n.value, 'value')]);
      case 'Print': return branch(lbl('Print', '', '', role), n.args.map((a) => node(a, '')));
      case 'Block': return branch(lbl('Block', '', '', role), n.body.map((s) => node(s, '')));
      case 'If': return branch(lbl('If', '', '', role), [node(n.condition, 'condition'), node(n.thenBranch, 'then'), node(n.elseBranch, 'else')]);
      case 'While': return branch(lbl('While', '', '', role), [node(n.condition, 'condition'), node(n.body, 'body')]);
      case 'Find': return branch(lbl('Find', n.dataset, '', role), [
        n.where ? node(n.where, 'where') : '',
        n.sort ? node(n.sort.expr, `sort by (${n.sort.dir})`) : '',
        n.limit ? node(n.limit, 'limit') : '',
        n.show === '*' ? `<li>${lbl('Show', 'all fields', '', '')}</li>` : n.show ? branch(lbl('Show', '', '', ''), n.show.map((s) => node(s, ''))) : ''
      ]);
      case 'Binary': return branch(lbl('Operator', n.op, n.type, role), [node(n.left, 'left'), node(n.right, 'right')]);
      case 'Unary': return branch(lbl('Operator', n.op, n.type, role), [node(n.operand, '')]);
      case 'Literal': return `<li>${lbl('Value', n.raw !== undefined ? n.raw : String(n.value), n.type || n.valueType, role)}</li>`;
      case 'Ident': return `<li>${lbl(n.isField || n.isSeries ? 'Field' : 'Variable', n.name, n.type, role)}</li>`;
      case 'Call': return branch(lbl('Function', `${n.name}()`, n.type, role), n.args.map((a) => node(a, '')));
      default: return '';
    }
  }

  function viewSymbols(p) {
    let html = failedNote(p);
    if (!p.symbols.length) return html + '<p class="muted">This program has no variables.</p>';
    html += '<h4 style="margin:0 0 8px">Symbol table</h4>';
    return html + table(['Variable', 'Type', 'Where it lives', 'Declared on line', 'Times used'],
      p.symbols.map((s) => [`<span class="code">${esc(s.name)}</span>`, s.type, s.level === 0 ? 'whole program' : `inside the block on line ${esc(s.scope.match(/line (\d+)/)[1])}`, s.line, s.uses]), [3, 4]);
  }

  function viewOptimization(p) {
    let html = failedNote(p);
    if (!p.log.length) return html + '<p class="muted">Nothing could be simplified in this program, so the code is used as it is.</p>';
    return html + table(['Line', 'What was done', 'Before', 'After'],
      p.log.map((o) => [o.line, esc(o.rule), `<span class="code">${esc(o.before)}</span>`, `<span class="code">${esc(o.after)}</span>`]), [0]);
  }

  function viewTAC(p) {
    let html = `<div class="chips"><div class="chip"><b>${p.quads.length}</b>Instructions</div><div class="chip"><b>${p.tempCount}</b>Temporary variables</div><div class="chip"><b>${p.labelCount}</b>Labels</div></div>`;
    html += `<div class="toggle"><button type="button" data-tac="tac" class="${tacMode === 'tac' ? 'on' : ''}">Three-address code</button><button type="button" data-tac="quad" class="${tacMode === 'quad' ? 'on' : ''}">Quadruples table</button></div>`;
    if (tacMode === 'tac') {
      html += `<div class="tac">${p.quads.map((q, i) => q.op === 'label'
        ? `<div><span class="i">${i}</span><span class="lbl">${esc(P.tacLine(q))}</span></div>`
        : `<div><span class="i">${i}</span><span class="ins">${esc(P.tacLine(q))}</span></div>`).join('')}</div>`;
    } else {
      html += table(['#', 'op', 'arg1', 'arg2', 'result'], P.quadrupleRows(p.quads).map((r, i) => [i, ...r.map((c) => `<span class="code">${esc(c)}</span>`)]), [0]);
    }
    return html;
  }

  function viewExecution(p) {
    let html = failedNote(p);
    html += `<div class="chips"><div class="chip"><b>${p.steps.toLocaleString('en-US')}</b>Instructions run</div><div class="chip"><b>${p.output.length}</b>Output blocks</div></div>`;
    const vars = Object.keys(p.variables);
    if (vars.length) {
      html += '<h4 style="margin:0 0 8px">Final values of your variables</h4>' +
        table(['Variable', 'Value'], vars.map((v) => [`<span class="code">${esc(v)}</span>`, esc(fmt(p.variables[v]))]));
    }
    return html;
  }

  // ---------- quick guide ----------
  function renderGuide() {
    const syntax = [
      ['Make a variable', 'number price = 120.5;'],
      ['Text and true/false', 'string s = "Cement";   bool ok = true;'],
      ['Short numbers', '5K = 5,000    2.5M = 2,500,000    1B'],
      ['Change a variable', 'price = price * 2;'],
      ['Print', 'PRINT "Total:", price;'],
      ['If / else', 'IF (price > 100) { ... } ELSE { ... }'],
      ['Loop', 'WHILE (i < 10) { i = i + 1; }'],
      ['Find stocks', 'FIND stocks WHERE pe < 10 SORT BY pe ASC LIMIT 5 SHOW symbol, close;'],
      ['Operators', '+ - * / %    == != < > <= >=    AND OR NOT'],
      ['Comments', '// one line      /* many lines */']
    ];
    $('guide').innerHTML =
      '<div><h4>Syntax</h4>' + table(['To do this', 'Write this'], syntax.map(([a, b]) => [esc(a), `<span class="code">${esc(b)}</span>`])) + '</div>' +
      '<div><h4>Stock fields (only inside FIND)</h4>' + table(['Field', 'Type', 'Meaning'],
        Object.keys(L.fields).map((f) => [`<span class="code">${f}</span>`, L.fields[f], esc(L.fieldDescriptions[f])])) + '</div>' +
      '<div><h4>Functions</h4>' + table(['Function', 'Where', 'Meaning'],
        Object.keys(L.functions).map((f) => {
          const [sig, meaning] = L.functions[f].description.split(' - ');
          return [`<span class="code">${esc(sig)}</span>`, L.functions[f].rowOnly ? 'inside FIND' : 'anywhere', esc(meaning)];
        })) + '</div>' +
      `<details><summary>Full grammar (EBNF)</summary><pre style="margin-top:10px">${esc(L.grammar)}</pre></details>`;
  }

  // ---------- examples ----------
  function loadExamples() {
    const opt = (e) => `<option value="${P.EXAMPLES.indexOf(e)}">${esc(e.title.replace(/^(Example|Invalid) \d+:\s*/, ''))}</option>`;
    $('examples').innerHTML =
      `<option value="" disabled>Choose an example...</option>
      <optgroup label="Working programs">${P.EXAMPLES.filter((e) => e.valid).map(opt).join('')}</optgroup>
      <optgroup label="Programs with mistakes (to see errors)">${P.EXAMPLES.filter((e) => !e.valid).map(opt).join('')}</optgroup>`;
  }

  function useExample(i) {
    source.value = P.EXAMPLES[i].code.replace(/^\n/, '');
    source.scrollTop = 0;
    selected = 'lexical';
    run();
  }

  // ---------- events ----------
  source.addEventListener('input', refreshEditor);
  source.addEventListener('scroll', syncScroll);
  source.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      source.setRangeText('    ', source.selectionStart, source.selectionEnd, 'end');
      refreshEditor();
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); }
  });
  $('runBtn').addEventListener('click', run);
  $('clearBtn').addEventListener('click', () => { source.value = ''; result = null; refreshEditor(); source.focus(); });
  $('examples').addEventListener('change', (e) => useExample(Number(e.target.value)));
  $('result').addEventListener('click', (e) => {
    const b = e.target.closest('[data-line]');
    if (b) goToLine(Number(b.dataset.line));
  });
  $('line').addEventListener('click', (e) => {
    const b = e.target.closest('.station');
    if (!b || !result) return;
    selected = b.dataset.phase;
    renderLine();
    renderPhase();
  });
  $('phaseView').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tac]');
    if (!b) return;
    tacMode = b.dataset.tac;
    renderPhase();
  });

  // ---------- start ----------
  loadExamples();
  renderGuide();
  const first = P.EXAMPLES.findIndex((e) => e.file === '02_value_screener.psxq');
  $('examples').value = String(first);
  useExample(first);
  window.PSXQL_UI = { run, useExample, select: (name) => { selected = name; renderLine(); renderPhase(); } };
})();
