/*
 * PSXQL Compiler - icg.js   (PHASE 5: INTERMEDIATE CODE GENERATION)
 * --------------------------------------------------------------
 * Turns the (optimized) AST into THREE-ADDRESS CODE (TAC).
 * Each instruction has at most one operator and three addresses,
 * and is stored as a QUADRUPLE: (op, arg1, arg2, result).
 *
 *   t1 = pe < 10              ( <, pe, 10, t1 )
 *   ifFalse t1 goto L2        ( ifFalse, t1, -, L2 )
 *
 * t1, t2 ... are compiler-made temporaries; L1, L2 ... are labels.
 * AND / OR use short-circuit jumps.
 * A FIND query becomes an explicit loop over the stock rows:
 *
 *   t1 = load stocks          load the table
 *   t2 = len t1               number of rows
 *   t3 = 0                    row index
 *   t4 = newlist              result list
 * L1: ...                     loop start: test t3 < t2
 *   t6 = t1[t3]               current row
 *   ...WHERE test, ifFalse ... goto L2
 *   ...build a result record, append it
 * L2: t3 = t3 + 1; goto L1
 * L3: sort / limit / display
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const { LANGUAGE } = P;

  // ---------- operand constructors ----------
  const Const = (v, t) => ({ k: 'const', v, t });
  const Name = (v) => ({ k: 'name', v });           // a field / dataset / function name

  function generate(ast) {
    const quads = [];
    let tempCount = 0;
    let labelCount = 0;
    let row = null;          // operand holding the current stock row (inside FIND)

    const newTemp = () => ({ k: 'temp', name: `t${++tempCount}` });
    const newLabel = () => ({ k: 'label', name: `L${++labelCount}` });
    const Var = (symbol) => ({ k: 'var', name: symbol.irName });

    function emit(op, arg1, arg2, result, line, extra) {
      quads.push(Object.assign({ op, arg1: arg1 || null, arg2: arg2 || null, result: result || null, line: line || 0 }, extra || {}));
    }

    // ---------- expressions: return the operand that holds the value ----------
    function genExpr(e) {
      switch (e.kind) {
        case 'Literal':
          return Const(e.value, e.valueType);

        case 'Ident': {
          if (e.isField) {
            const t = newTemp();
            emit('getfield', row, Name(e.name), t, e.line);
            return t;
          }
          return Var(e.symbol);
        }

        case 'Unary': {
          const a = genExpr(e.operand);
          const t = newTemp();
          emit(e.op === '-' ? 'neg' : 'not', a, null, t, e.line);
          return t;
        }

        case 'Binary': {
          if (e.op === 'AND' || e.op === 'OR') {
            // short-circuit: the right side is only evaluated when needed
            const a = genExpr(e.left);
            const t = newTemp();
            const end = newLabel();
            emit('assign', a, null, t, e.line);
            emit(e.op === 'AND' ? 'ifFalse' : 'ifTrue', t, null, end, e.line);
            const b = genExpr(e.right);
            emit('assign', b, null, t, e.line);
            emit('label', null, null, end, e.line);
            return t;
          }
          const a = genExpr(e.left);
          const b = genExpr(e.right);
          const t = newTemp();
          emit(e.op, a, b, t, e.line);
          return t;
        }

        case 'Call': {
          const fn = LANGUAGE.functions[e.name];
          const args = e.args.map((a) => (a.isSeries ? Name(a.name) : genExpr(a)));
          if (fn.rowOnly) args.unshift(row);
          args.forEach((a) => emit('param', a, null, null, e.line));
          const t = newTemp();
          emit('call', Name(e.name), Const(args.length, 'number'), t, e.line);
          return t;
        }

        default:
          throw new Error(`ICG: unknown expression ${e.kind}`);
      }
    }

    // ---------- statements ----------
    function genStatement(s) {
      switch (s.kind) {
        case 'VarDecl': {
          const v = s.init ? genExpr(s.init) : Const(s.defaultValue, s.varType);
          emit('assign', v, null, Var(s.symbol), s.line);
          return;
        }
        case 'Assign': {
          const v = genExpr(s.value);
          emit('assign', v, null, Var(s.symbol), s.line);
          return;
        }
        case 'Print': {
          const args = s.args.map(genExpr);
          args.forEach((a) => emit('param', a, null, null, s.line));
          emit('call', Name('print'), Const(args.length, 'number'), null, s.line);
          return;
        }
        case 'Block':
          s.body.forEach(genStatement);
          return;
        case 'If': {
          const c = genExpr(s.condition);
          const elseLabel = newLabel();
          emit('ifFalse', c, null, elseLabel, s.line);
          genStatement(s.thenBranch);
          if (s.elseBranch) {
            const endLabel = newLabel();
            emit('goto', null, null, endLabel, s.line);
            emit('label', null, null, elseLabel, s.line);
            genStatement(s.elseBranch);
            emit('label', null, null, endLabel, s.line);
          } else {
            emit('label', null, null, elseLabel, s.line);
          }
          return;
        }
        case 'While': {
          const start = newLabel();
          const end = newLabel();
          emit('label', null, null, start, s.line);
          const c = genExpr(s.condition);
          emit('ifFalse', c, null, end, s.line);
          genStatement(s.body);
          emit('goto', null, null, start, s.line);
          emit('label', null, null, end, s.line);
          return;
        }
        case 'Find':
          return genFind(s);
        default:
          throw new Error(`ICG: unknown statement ${s.kind}`);
      }
    }

    function genFind(s) {
      const L = s.line;
      const table = newTemp();
      const count = newTemp();
      const index = newTemp();
      const list = newTemp();
      const loop = newLabel();
      const next = newLabel();
      const end = newLabel();

      emit('load', Name(s.dataset), null, table, L);
      emit('len', table, null, count, L);
      emit('assign', Const(0, 'number'), null, index, L);
      emit('newlist', null, null, list, L);

      emit('label', null, null, loop, L);
      const test = newTemp();
      emit('<', index, count, test, L);
      emit('ifFalse', test, null, end, L);

      row = newTemp();
      emit('getrow', table, index, row, L);

      if (s.where) {
        const w = genExpr(s.where);
        emit('ifFalse', w, null, next, s.where.line);
      }

      const record = newTemp();
      if (s.show === '*') {
        emit('copy', row, null, record, L);
      } else {
        emit('newrec', null, null, record, L);
        const exprs = Array.isArray(s.show)
          ? s.show
          : LANGUAGE.defaultShowColumns.map((f) => ({ kind: 'Ident', name: f, isField: true, line: L }));
        exprs.forEach((e, i) => {
          const v = genExpr(e);
          emit('setfield', v, Name(s.columns[i]), record, L);
        });
      }
      if (s.sort) {
        const k = genExpr(s.sort.expr);
        emit('setfield', k, Name('__sortkey'), record, L);
      }
      emit('append', list, record, null, L);

      emit('label', null, null, next, L);
      emit('+', index, Const(1, 'number'), index, L);
      emit('goto', null, null, loop, L);
      emit('label', null, null, end, L);
      row = null;

      if (s.sort) emit('sort', list, Name(s.sort.dir), null, L);
      if (s.limit) {
        const n = genExpr(s.limit);
        emit('limit', list, n, null, L);
      }
      emit('display', list, null, null, L, { columns: s.columns });
    }

    ast.body.forEach(genStatement);
    emit('halt', null, null, null, 0);
    return { quads, tempCount, labelCount };
  }

  // ---------- printing ----------
  function fmt(o) {
    if (!o) return '';
    switch (o.k) {
      case 'const':
        if (o.t === 'string') return JSON.stringify(o.v);
        if (o.t === 'number') return P.formatNumber(o.v);
        return String(o.v);
      case 'name': return o.v;
      default: return o.name;
    }
  }

  /** One quadruple as a line of three-address code. */
  function toTAC(q) {
    const a1 = fmt(q.arg1);
    const a2 = fmt(q.arg2);
    const r = fmt(q.result);
    switch (q.op) {
      case 'assign': return `${r} = ${a1}`;
      case 'neg': return `${r} = - ${a1}`;
      case 'not': return `${r} = not ${a1}`;
      case 'label': return `${r}:`;
      case 'goto': return `goto ${r}`;
      case 'ifFalse': return `ifFalse ${a1} goto ${r}`;
      case 'ifTrue': return `if ${a1} goto ${r}`;
      case 'param': return `param ${a1}`;
      case 'call': return q.result ? `${r} = call ${a1}, ${a2}` : `call ${a1}, ${a2}`;
      case 'load': return `${r} = load ${a1}`;
      case 'len': return `${r} = len ${a1}`;
      case 'newlist': return `${r} = newlist`;
      case 'newrec': return `${r} = newrecord`;
      case 'copy': return `${r} = copy ${a1}`;
      case 'getrow': return `${r} = ${a1}[${a2}]`;
      case 'getfield': return `${r} = ${a1}.${a2}`;
      case 'setfield': return `${r}.${a2} = ${a1}`;
      case 'append': return `append ${a1}, ${a2}`;
      case 'sort': return `sort ${a1} by __sortkey ${a2}`;
      case 'limit': return `limit ${a1}, ${a2}`;
      case 'display': return `display ${a1}`;
      case 'halt': return 'halt';
      default: return `${r} = ${a1} ${q.op} ${a2}`;
    }
  }

  /** The whole program as numbered TAC text. */
  function listing(quads) {
    return quads.map((q, i) => {
      const num = String(i).padStart(3, ' ');
      return q.op === 'label' ? `${num}  ${toTAC(q)}` : `${num}      ${toTAC(q)}`;
    }).join('\n');
  }

  /** Quadruple table rows: [op, arg1, arg2, result] */
  function quadrupleRows(quads) {
    return quads.map((q) => [q.op, fmt(q.arg1), fmt(q.arg2), fmt(q.result)]);
  }

  P.generateTAC = generate;
  P.tacLine = toTAC;
  P.tacListing = listing;
  P.quadrupleRows = quadrupleRows;
  P.formatOperand = fmt;
})(typeof window !== 'undefined' ? window : globalThis);
