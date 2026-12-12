/*
 * PSXQL Compiler - optimizer.js   (PHASE 4: CODE OPTIMIZATION)
 * --------------------------------------------------------------
 * Machine-independent optimizations done on the AST before
 * intermediate code is generated:
 *
 *  1. Constant folding        2 * 5M          ->  10000000
 *  2. Algebraic simplification x * 1, x + 0    ->  x
 *  3. Boolean simplification  true AND c      ->  c
 *  4. Dead code elimination   IF (false) {...} is removed
 *  5. Useless filter removal  WHERE true      ->  (no filter)
 *
 * Division by a constant zero is detected here as an error.
 * Every change is written to a log so it can be shown in the UI.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const { CompileError, CompileWarning, exprToString } = P;

  // Copy the AST so the original (shown in the parse tree) is not changed.
  // Symbol objects are shared, not copied.
  function clone(n) {
    if (Array.isArray(n)) return n.map(clone);
    if (n && typeof n === 'object') {
      const out = {};
      for (const k of Object.keys(n)) out[k] = k === 'symbol' ? n[k] : clone(n[k]);
      return out;
    }
    return n;
  }

  const isLit = (e) => e && e.kind === 'Literal';
  const isNum = (e, v) => isLit(e) && e.valueType === 'number' && e.value === v;
  const isBool = (e, v) => isLit(e) && e.valueType === 'bool' && e.value === v;

  function literal(from, valueType, value) {
    return { kind: 'Literal', line: from.line, col: from.col, valueType, value, type: valueType };
  }

  function optimize(inputAst) {
    const ast = clone(inputAst);
    const log = [];
    const errors = [];
    const warnings = [];

    function record(node, rule, before, after) {
      log.push({ line: node.line, rule, before, after });
    }

    function textOf(v) {
      return exprToString(literal({}, typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : 'string', v));
    }

    // ---------- expressions ----------
    function fold(e) {
      if (!e) return e;
      switch (e.kind) {
        case 'Binary': return foldBinary(e);
        case 'Unary': return foldUnary(e);
        case 'Call': return foldCall(e);
        default: return e;
      }
    }

    function foldBinary(e) {
      const before = exprToString(e);
      e.left = fold(e.left);
      e.right = fold(e.right);
      const { left: l, right: r, op } = e;

      // dividing by a constant 0 is always wrong
      if ((op === '/' || op === '%') && isNum(r, 0)) {
        errors.push(new CompileError('Optimization', `Division by zero in '${before}' (the divisor is always 0)`, e.line, e.col,
          'Dividing by zero is not allowed'));
        return e;
      }

      // 1. both sides are constants -> compute now
      if (isLit(l) && isLit(r)) {
        const value = compute(op, l.value, r.value);
        const result = literal(e, e.type, value);
        record(e, 'Constant folding', before, exprToString(result));
        return result;
      }

      // 2. algebraic simplification (numbers only)
      if (e.type === 'number') {
        if ((op === '*' && isNum(r, 1)) || (op === '/' && isNum(r, 1)) || ((op === '+' || op === '-') && isNum(r, 0))) {
          record(e, 'Algebraic simplification', before, exprToString(l));
          return l;
        }
        if ((op === '*' && isNum(l, 1)) || (op === '+' && isNum(l, 0))) {
          record(e, 'Algebraic simplification', before, exprToString(r));
          return r;
        }
        if (op === '*' && (isNum(l, 0) || isNum(r, 0))) {
          record(e, 'Algebraic simplification', before, '0');
          return literal(e, 'number', 0);
        }
      }

      // 3. boolean simplification
      if (op === 'AND') {
        if (isBool(l, true)) { record(e, 'Boolean simplification', before, exprToString(r)); return r; }
        if (isBool(r, true)) { record(e, 'Boolean simplification', before, exprToString(l)); return l; }
        if (isBool(l, false) || isBool(r, false)) { record(e, 'Boolean simplification', before, 'false'); return literal(e, 'bool', false); }
      }
      if (op === 'OR') {
        if (isBool(l, false)) { record(e, 'Boolean simplification', before, exprToString(r)); return r; }
        if (isBool(r, false)) { record(e, 'Boolean simplification', before, exprToString(l)); return l; }
        if (isBool(l, true) || isBool(r, true)) { record(e, 'Boolean simplification', before, 'true'); return literal(e, 'bool', true); }
      }
      return e;
    }

    function foldUnary(e) {
      const before = exprToString(e);
      e.operand = fold(e.operand);
      if (isLit(e.operand)) {
        const value = e.op === '-' ? -e.operand.value : !e.operand.value;
        const result = literal(e, e.type, value);
        record(e, 'Constant folding', before, exprToString(result));
        return result;
      }
      return e;
    }

    function foldCall(e) {
      const before = exprToString(e);
      e.args = e.args.map((a) => (a.isSeries ? a : fold(a)));
      if ((e.name === 'abs' || e.name === 'round') && e.args.every(isLit)) {
        const x = e.args[0].value;
        const d = e.args[1] ? e.args[1].value : 0;
        const value = e.name === 'abs' ? Math.abs(x) : Math.round(x * Math.pow(10, d)) / Math.pow(10, d);
        const result = literal(e, 'number', value);
        record(e, 'Constant folding', before, exprToString(result));
        return result;
      }
      return e;
    }

    function compute(op, a, b) {
      switch (op) {
        case '+': return typeof a === 'string' || typeof b === 'string' ? valueToText(a) + valueToText(b) : a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '%': return a % b;
        case '<': return a < b;
        case '>': return a > b;
        case '<=': return a <= b;
        case '>=': return a >= b;
        case '==': return a === b;
        case '!=': return a !== b;
        case 'AND': return a && b;
        case 'OR': return a || b;
        default: return a;
      }
    }

    function valueToText(v) {
      return typeof v === 'number' ? P.formatNumber(v) : String(v);
    }

    // ---------- statements ----------
    function optStatements(list) {
      const out = [];
      for (const s of list) {
        const r = optStatement(s);
        if (r === null) continue;
        if (Array.isArray(r)) out.push(...r); else out.push(r);
      }
      return out;
    }

    function optStatement(s) {
      switch (s.kind) {
        case 'VarDecl':
          s.init = fold(s.init);
          return s;
        case 'Assign':
          s.value = fold(s.value);
          return s;
        case 'Print':
          s.args = s.args.map(fold);
          return s;
        case 'Block':
          s.body = optStatements(s.body);
          return s;
        case 'If': {
          s.condition = fold(s.condition);
          s.thenBranch = optStatement(s.thenBranch);
          if (s.elseBranch) s.elseBranch = optStatement(s.elseBranch);
          if (isLit(s.condition)) {
            const shape = s.elseBranch ? '{ A } ELSE { B }' : '{ A }';
            if (s.condition.value) {
              record(s, 'Dead code elimination', `IF (true) ${shape}`, s.elseBranch ? 'A (ELSE branch removed)' : 'A (condition test removed)');
              return s.thenBranch;
            }
            record(s, 'Dead code elimination', `IF (false) ${shape}`, s.elseBranch ? 'B (IF branch removed)' : '(whole IF removed)');
            return s.elseBranch || null;
          }
          return s;
        }
        case 'While':
          s.condition = fold(s.condition);
          s.body = optStatement(s.body);
          if (isBool(s.condition, false)) {
            record(s, 'Dead code elimination', 'WHILE (false) { ... }', '(loop removed - it never runs)');
            return null;
          }
          if (isBool(s.condition, true)) {
            warnings.push(new CompileWarning('Optimization', 'WHILE (true) never stops - the program will hit the step limit', s.line, s.col));
          }
          return s;
        case 'Find': {
          if (s.where) {
            s.where = fold(s.where);
            if (isBool(s.where, true)) {
              record(s, 'Useless filter removal', 'WHERE true', '(no filter)');
              s.where = null;
            } else if (isBool(s.where, false)) {
              warnings.push(new CompileWarning('Optimization', 'WHERE condition is always false - this query will return no stocks', s.line, s.col));
            }
          }
          if (s.sort) s.sort.expr = fold(s.sort.expr);
          if (s.limit) s.limit = fold(s.limit);
          if (Array.isArray(s.show)) s.show = s.show.map(fold);
          return s;
        }
        default:
          return s;
      }
    }

    ast.body = optStatements(ast.body);
    return { ast, log, errors, warnings };
  }

  P.optimize = optimize;
})(typeof window !== 'undefined' ? window : globalThis);
