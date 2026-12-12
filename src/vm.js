/*
 * PSXQL Compiler - vm.js   (PHASE 6: EXECUTION)
 * --------------------------------------------------------------
 * A small virtual machine that runs the three-address code
 * produced by icg.js, one quadruple at a time. Running the TAC
 * (instead of the AST) proves that the generated intermediate
 * code is correct.
 *
 * Runtime errors (division by zero, endless loops, bad LIMIT ...)
 * are reported with the source line number.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const { CompileError, LANGUAGE } = P;

  const MAX_STEPS = 2000000;

  class RuntimeError extends Error {
    constructor(message, line, hint) {
      super(message);
      this.line = line;
      this.hint = hint;
    }
  }

  function valueToText(v) {
    if (typeof v === 'number') return P.formatNumber(Math.round(v * 10000) / 10000);
    return String(v);
  }

  // ---------- built-in functions ----------
  function series(row, field, n, fname, line) {
    const fn = LANGUAGE.functions[fname];
    if (!Number.isInteger(n) || n < 1 || n > fn.maxPeriod) {
      throw new RuntimeError(`${fname}() period must be a whole number from 1 to ${fn.maxPeriod}, but it is ${valueToText(n)}`, line);
    }
    return row.history[field];
  }

  const BUILTINS = {
    abs: (line, x) => Math.abs(x),
    round: (line, x, d = 0) => Math.round(x * Math.pow(10, d)) / Math.pow(10, d),
    sma: (line, row, field, n) => {
      const h = series(row, field, n, 'sma', line).slice(-n);
      return h.reduce((s, v) => s + v, 0) / h.length;
    },
    change: (line, row, field, n) => {
      const h = series(row, field, n, 'change', line);
      const last = h[h.length - 1];
      const before = h[h.length - 1 - n];
      return ((last - before) / before) * 100;
    },
    max: (line, row, field, n) => Math.max(...series(row, field, n, 'max', line).slice(-n)),
    min: (line, row, field, n) => Math.min(...series(row, field, n, 'min', line).slice(-n))
  };

  function execute(quads, data) {
    const vars = new Map();
    const temps = new Map();
    const labels = {};
    const params = [];
    const output = [];
    quads.forEach((q, i) => { if (q.op === 'label') labels[q.result.name] = i; });

    function get(o) {
      switch (o.k) {
        case 'const': return o.v;
        case 'name': return o.v;
        case 'var': return vars.get(o.name);
        case 'temp': return temps.get(o.name);
        default: return undefined;
      }
    }

    function set(o, v) {
      (o.k === 'var' ? vars : temps).set(o.name, v);
    }

    function arith(op, a, b, line) {
      switch (op) {
        case '+':
          if (typeof a === 'string' || typeof b === 'string') return valueToText(a) + valueToText(b);
          return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/':
          if (b === 0) throw new RuntimeError('Division by zero', line, 'Check that the divisor is not 0 before dividing');
          return a / b;
        case '%':
          if (b === 0) throw new RuntimeError('Modulo by zero', line);
          return a % b;
        case '<': return a < b;
        case '>': return a > b;
        case '<=': return a <= b;
        case '>=': return a >= b;
        case '==': return a === b;
        case '!=': return a !== b;
        default: throw new RuntimeError(`Unknown operator ${op}`, line);
      }
    }

    let pc = 0;
    let steps = 0;
    try {
      while (pc < quads.length) {
        if (++steps > MAX_STEPS) {
          throw new RuntimeError(`Program stopped after ${MAX_STEPS.toLocaleString()} steps (probably an endless loop)`,
            quads[pc].line, 'Make sure the WHILE condition eventually becomes false');
        }
        const q = quads[pc];
        let jump = null;

        switch (q.op) {
          case 'assign': set(q.result, get(q.arg1)); break;
          case 'neg': set(q.result, -get(q.arg1)); break;
          case 'not': set(q.result, !get(q.arg1)); break;
          case 'label': break;
          case 'goto': jump = q.result.name; break;
          case 'ifFalse': if (!get(q.arg1)) jump = q.result.name; break;
          case 'ifTrue': if (get(q.arg1)) jump = q.result.name; break;
          case 'param': params.push(get(q.arg1)); break;
          case 'call': {
            const name = q.arg1.v;
            const n = get(q.arg2);
            const args = params.splice(params.length - n, n);
            if (name === 'print') {
              output.push({ kind: 'print', line: q.line, text: args.map(valueToText).join(' ') });
            } else {
              set(q.result, BUILTINS[name](q.line, ...args));
            }
            break;
          }
          case 'load': {
            const ds = data[q.arg1.v];
            set(q.result, ds);
            break;
          }
          case 'len': set(q.result, get(q.arg1).length); break;
          case 'newlist': set(q.result, []); break;
          case 'newrec': set(q.result, {}); break;
          case 'copy': {
            const src = get(q.arg1);
            const rec = {};
            Object.keys(LANGUAGE.fields).forEach((f) => { rec[f] = src[f]; });
            set(q.result, rec);
            break;
          }
          case 'getrow': set(q.result, get(q.arg1)[get(q.arg2)]); break;
          case 'getfield': set(q.result, get(q.arg1)[q.arg2.v]); break;
          case 'setfield': get(q.result)[q.arg2.v] = get(q.arg1); break;
          case 'append': get(q.arg1).push(get(q.arg2)); break;
          case 'sort': {
            const dir = q.arg2.v === 'DESC' ? -1 : 1;
            get(q.arg1).sort((x, y) => {
              const a = x.__sortkey;
              const b = y.__sortkey;
              if (typeof a === 'string') return a.localeCompare(b) * dir;
              return (a - b) * dir;
            });
            break;
          }
          case 'limit': {
            const n = get(q.arg2);
            if (!Number.isInteger(n) || n < 1) {
              throw new RuntimeError(`LIMIT must be a positive whole number, but it is ${valueToText(n)}`, q.line);
            }
            const list = get(q.arg1);
            if (list.length > n) list.length = n;
            break;
          }
          case 'display': {
            const list = get(q.arg1);
            output.push({
              kind: 'table',
              line: q.line,
              columns: q.columns,
              rows: list.map((rec) => q.columns.map((c) => rec[c]))
            });
            break;
          }
          case 'halt': pc = quads.length; continue;
          default:
            if (q.result) set(q.result, arith(q.op, get(q.arg1), get(q.arg2), q.line));
        }

        pc = jump !== null ? labels[jump] : pc + 1;
      }
    } catch (e) {
      if (!(e instanceof RuntimeError)) throw e;
      return {
        output,
        steps,
        variables: snapshot(vars),
        errors: [new CompileError('Runtime', e.message, e.line, 1, e.hint)]
      };
    }
    return { output, steps, variables: snapshot(vars), errors: [] };
  }

  function snapshot(vars) {
    const out = {};
    for (const [k, v] of vars) out[k] = v;
    return out;
  }

  P.execute = execute;
  P.valueToText = valueToText;
})(typeof window !== 'undefined' ? window : globalThis);
