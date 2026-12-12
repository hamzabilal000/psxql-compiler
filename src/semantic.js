/*
 * PSXQL Compiler - semantic.js   (PHASE 3: SEMANTIC ANALYSIS)
 * --------------------------------------------------------------
 * Walks the AST and checks the MEANING of the program:
 *
 *  - every variable is declared before use, and not declared twice
 *    in the same scope
 *  - types match (number / string / bool) in declarations,
 *    assignments, operators and conditions
 *  - stock fields (close, pe, ...) are only used inside FIND
 *  - functions exist, get the right number and type of arguments,
 *    and history functions (sma, change ...) are only used inside FIND
 *  - FIND uses a known dataset, WHERE is a bool, LIMIT is a positive
 *    whole number
 *
 * It also fills the symbol table and writes the type of every
 * expression into the AST (node.type), which later phases use.
 * Unused variables produce warnings.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const { CompileError, CompileWarning, SymbolTable, LANGUAGE, suggest, exprToString } = P;

  const DEFAULTS = { number: 0, string: '', bool: false };

  function article(type) {
    return type === 'error' ? 'an invalid' : 'a';
  }

  function analyze(ast) {
    const table = new SymbolTable();
    const errors = [];
    const warnings = [];
    let inQuery = false;

    const fields = LANGUAGE.fields;
    const functions = LANGUAGE.functions;

    function error(node, message, hint) {
      errors.push(new CompileError('Semantic', message, node.line, node.col, hint));
    }

    // ---------- statements ----------
    function visitStatements(list) {
      list.forEach(visitStatement);
    }

    function visitStatement(s) {
      switch (s.kind) {
        case 'VarDecl': return visitVarDecl(s);
        case 'Assign': return visitAssign(s);
        case 'Print': s.args.forEach(typeOf); return;
        case 'If': return visitIf(s);
        case 'While': return visitWhile(s);
        case 'Block':
          table.enterScope(s.line);
          visitStatements(s.body);
          table.exitScope();
          return;
        case 'Find': return visitFind(s);
        default: return;
      }
    }

    function visitVarDecl(s) {
      if (fields[s.name] !== undefined) {
        error(s, `'${s.name}' is a stock field name and cannot be used as a variable name`,
          `Choose another name, e.g. my_${s.name}`);
      } else if (functions[s.name]) {
        error(s, `'${s.name}' is a built-in function name and cannot be used as a variable name`);
      } else if (LANGUAGE.datasets.includes(s.name)) {
        error(s, `'${s.name}' is the dataset name and cannot be used as a variable name`);
      }

      // Check the initial value BEFORE declaring, so "number x = x + 1;" is an error.
      if (s.init) {
        const t = typeOf(s.init);
        if (t !== 'error' && t !== s.varType) {
          error(s.init, `Type mismatch: cannot assign ${article(t)} ${t} value to ${s.varType} variable '${s.name}'`,
            hintForConversion(t, s.varType));
        }
      }

      const result = table.declare(s.name, s.varType, s.line, s.col);
      if (result.existing) {
        error(s, `Variable '${s.name}' is already declared in this scope (at line ${result.existing.line})`,
          `To change its value, write: ${s.name} = ...;`);
        s.symbol = result.existing;
        return;
      }
      s.symbol = result.symbol;
      s.symbol.initialized = true; // un-initialised variables get a default value
      s.defaultValue = DEFAULTS[s.varType];
      if (s.init) s.symbol.assignments++;
    }

    function visitAssign(s) {
      const valueType = typeOf(s.value);
      const symbol = table.lookup(s.name);
      if (!symbol) {
        if (fields[s.name] !== undefined) {
          error(s, `Cannot assign to stock field '${s.name}' (fields are read-only)`);
        } else {
          undeclaredError(s, s.name);
        }
        return;
      }
      s.symbol = symbol;
      symbol.assignments++;
      if (valueType !== 'error' && valueType !== symbol.type) {
        error(s.value, `Type mismatch: cannot assign ${article(valueType)} ${valueType} value to ${symbol.type} variable '${s.name}'`,
          hintForConversion(valueType, symbol.type));
      }
    }

    function visitIf(s) {
      checkCondition(s.condition, 'IF');
      visitStatement(s.thenBranch);
      if (s.elseBranch) visitStatement(s.elseBranch);
    }

    function visitWhile(s) {
      checkCondition(s.condition, 'WHILE');
      visitStatement(s.body);
    }

    function checkCondition(cond, where) {
      const t = typeOf(cond);
      if (t !== 'error' && t !== 'bool') {
        error(cond, `${where} condition must be a bool (true/false), but it is ${article(t)} ${t}`,
          t === 'number' ? 'Use a comparison, e.g. x > 0' : 'Use a comparison, e.g. name == "LUCK"');
      }
    }

    function visitFind(s) {
      if (!LANGUAGE.datasets.includes(s.dataset)) {
        const guess = suggest(s.dataset, LANGUAGE.datasets);
        errors.push(new CompileError('Semantic', `Unknown dataset '${s.dataset}'`, s.datasetLine, s.datasetCol,
          guess ? `Did you mean '${guess}'?` : `Available datasets: ${LANGUAGE.datasets.join(', ')}`));
      }

      inQuery = true;
      if (s.where) {
        const t = typeOf(s.where);
        if (t !== 'error' && t !== 'bool') {
          error(s.where, `WHERE condition must be a bool (true/false), but it is ${article(t)} ${t}`,
            'Use a comparison, e.g. WHERE pe < 10');
        }
      }
      if (s.sort) typeOf(s.sort.expr);
      if (Array.isArray(s.show)) s.show.forEach(typeOf);
      inQuery = false;

      // Column headings of the result table (taken from the source text)
      if (s.show === '*') s.columns = Object.keys(fields);
      else if (Array.isArray(s.show)) s.columns = s.show.map(exprToString);
      else s.columns = LANGUAGE.defaultShowColumns.slice();

      // LIMIT is evaluated once, outside the row loop, so fields are not allowed
      if (s.limit) {
        const t = typeOf(s.limit);
        if (t !== 'error' && t !== 'number') {
          error(s.limit, `LIMIT must be a number, but it is ${article(t)} ${t}`);
        } else if (s.limit.kind === 'Literal' && (s.limit.value <= 0 || !Number.isInteger(s.limit.value))) {
          error(s.limit, `LIMIT must be a positive whole number, but it is ${exprToString(s.limit)}`);
        }
      }
    }

    // ---------- expressions: returns 'number' | 'string' | 'bool' | 'error' ----------
    function typeOf(e) {
      e.type = computeType(e);
      return e.type;
    }

    function computeType(e) {
      switch (e.kind) {
        case 'Literal': return e.valueType;
        case 'Ident': return identType(e);
        case 'Unary': return unaryType(e);
        case 'Binary': return binaryType(e);
        case 'Call': return callType(e);
        default: return 'error';
      }
    }

    function identType(e) {
      if (fields[e.name] !== undefined) {
        if (inQuery) {
          e.isField = true;
          return fields[e.name];
        }
        error(e, `'${e.name}' is a stock field and can only be used inside a FIND query`,
          `Example: FIND stocks WHERE ${e.name} > 0 SHOW symbol, ${e.name};`);
        return 'error';
      }
      const symbol = table.lookup(e.name);
      if (!symbol) {
        undeclaredError(e, e.name);
        return 'error';
      }
      symbol.uses++;
      e.symbol = symbol;
      return symbol.type;
    }

    function unaryType(e) {
      const t = typeOf(e.operand);
      if (t === 'error') return 'error';
      if (e.op === '-') {
        if (t !== 'number') { error(e, `Operator '-' needs a number, but got ${article(t)} ${t}`); return 'error'; }
        return 'number';
      }
      if (t !== 'bool') { error(e, `NOT needs a bool value, but got ${article(t)} ${t}`); return 'error'; }
      return 'bool';
    }

    function binaryType(e) {
      const lt = typeOf(e.left);
      const rt = typeOf(e.right);
      if (lt === 'error' || rt === 'error') return 'error';
      const op = e.op;

      if (op === '+') {
        if (lt === 'number' && rt === 'number') return 'number';
        if (lt === 'string' || rt === 'string') return 'string'; // text joining
        error(e, `Operator '+' cannot be used with ${lt} and ${rt}`, 'Use + to add numbers or to join text');
        return 'error';
      }
      if (['-', '*', '/', '%'].includes(op)) {
        if (lt === 'number' && rt === 'number') return 'number';
        error(e, `Operator '${op}' cannot be used with ${lt} and ${rt}`, 'Arithmetic only works on numbers');
        return 'error';
      }
      if (['<', '>', '<=', '>='].includes(op)) {
        if (lt === 'number' && rt === 'number') return 'bool';
        error(e, `Operator '${op}' can only compare numbers, but got ${lt} and ${rt}`,
          lt === 'string' || rt === 'string' ? "To compare text, use '==' or '!='" : '');
        return 'error';
      }
      if (op === '==' || op === '!=') {
        if (lt === rt) return 'bool';
        error(e, `Cannot compare ${article(lt)} ${lt} with ${article(rt)} ${rt} using '${op}'`,
          'Both sides of a comparison must have the same type');
        return 'error';
      }
      if (op === 'AND' || op === 'OR') {
        if (lt === 'bool' && rt === 'bool') return 'bool';
        error(e, `'${op}' needs bool values on both sides, but got ${lt} and ${rt}`,
          'Each side should be a comparison, e.g. pe < 10 AND volume > 1M');
        return 'error';
      }
      return 'error';
    }

    function callType(e) {
      const f = functions[e.name];
      if (!f) {
        if (table.lookup(e.name)) {
          error(e, `'${e.name}' is a variable, not a function`);
        } else {
          const guess = suggest(e.name, Object.keys(functions));
          const wantsAverage = suggest(e.name, ['average', 'avg', 'mean']);
          error(e, `Unknown function '${e.name}()'`,
            guess ? `Did you mean '${guess}()'?`
              : wantsAverage ? 'For an average price use sma(close, n)'
                : `Available functions: ${Object.keys(functions).join(', ')}`);
        }
        e.args.forEach(typeOf);
        return 'error';
      }

      let ok = true;
      if (f.rowOnly && !inQuery) {
        error(e, `Function '${e.name}()' works on price history, so it can only be used inside a FIND query`,
          `Example: FIND stocks WHERE close > ${e.name}(close, 20);`);
        ok = false;
      }
      if (e.args.length < f.min || e.args.length > f.max) {
        const expected = f.min === f.max ? `${f.min}` : `${f.min} or ${f.max}`;
        error(e, `Function '${e.name}()' needs ${expected} argument(s), but got ${e.args.length}`, f.description);
        e.args.forEach((a) => { if (!(a.kind === 'Ident' && LANGUAGE.seriesFields.includes(a.name))) typeOf(a); });
        return 'error';
      }

      e.args.forEach((arg, idx) => {
        const want = f.params[idx];
        if (want === 'series') {
          if (arg.kind === 'Ident' && LANGUAGE.seriesFields.includes(arg.name)) {
            arg.isSeries = true;
            arg.type = 'series';
          } else {
            error(arg, `The first argument of ${e.name}() must be a price series (${LANGUAGE.seriesFields.join(', ')}), but got '${exprToString(arg)}'`,
              f.description);
            ok = false;
          }
          return;
        }
        const t = typeOf(arg);
        if (t !== 'error' && t !== 'number') {
          error(arg, `Argument ${idx + 1} of ${e.name}() must be a number, but got ${article(t)} ${t}`, f.description);
          ok = false;
        } else if (f.maxPeriod && arg.kind === 'Literal') {
          if (!Number.isInteger(arg.value) || arg.value < 1 || arg.value > f.maxPeriod) {
            error(arg, `${e.name}() period must be a whole number from 1 to ${f.maxPeriod} days, but got ${exprToString(arg)}`,
              `The dataset has ${LANGUAGE.historyDays} days of price history`);
            ok = false;
          }
        }
      });
      return ok ? f.returns : 'error';
    }

    function undeclaredError(node, name) {
      const candidates = table.visibleNames();
      if (inQuery) candidates.push(...Object.keys(fields));
      let guess = suggest(name, candidates);
      if (!guess && inQuery) {
        guess = Object.keys(fields).find((f) => f.startsWith(name.toLowerCase())) || null;
      }
      let hint = guess ? `Did you mean '${guess}'?` : `Declare it first, e.g. number ${name} = 0;`;
      if (!inQuery && !guess) {
        const fieldGuess = suggest(name, Object.keys(fields));
        if (fieldGuess) hint = `'${fieldGuess}' is a stock field - fields can only be used inside FIND`;
      }
      error(node, `Variable '${name}' is not declared`, hint);
    }

    function hintForConversion(from, to) {
      if (from === 'string' && to === 'number') return 'Remove the quotes to write a number, e.g. 100 instead of "100"';
      if (from === 'number' && to === 'string') return 'Put text inside double quotes, e.g. "100"';
      if (to === 'bool') return 'A bool can only hold true, false or a comparison';
      return '';
    }

    // ---------- run ----------
    visitStatements(ast.body);

    for (const s of table.allSymbols) {
      if (s.uses === 0) {
        warnings.push(new CompileWarning('Semantic', `Variable '${s.name}' is declared but never used`, s.line, s.col));
      }
    }

    return { ast, errors, warnings, symbols: table.allSymbols };
  }

  P.analyze = analyze;
})(typeof window !== 'undefined' ? window : globalThis);
