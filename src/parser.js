/*
 * PSXQL Compiler - parser.js   (PHASE 2: SYNTAX ANALYSIS)
 * --------------------------------------------------------------
 * A hand-written RECURSIVE DESCENT parser. There is one function for
 * each grammar rule (see language.js). The parser checks that the
 * tokens follow the grammar and builds an Abstract Syntax Tree (AST).
 *
 * Error recovery ("panic mode"): when a syntax error is found, the
 * error is recorded, the parser skips tokens until a safe point (the
 * next ';' or the start of the next statement) and continues. This
 * way several syntax errors can be reported in one compilation.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const { CompileError, suggest } = P;

  class ParseError extends Error {}

  const STATEMENT_START = ['NUMBER', 'STRING', 'BOOL', 'PRINT', 'IF', 'WHILE', 'FIND', '{'];
  const COMPARISON_OPS = ['==', '!=', '<', '>', '<=', '>='];
  const MAX_ERRORS = 25;

  function parse(tokens) {
    let pos = 0;
    const errors = [];

    // ---------- helpers ----------
    const peek = () => tokens[pos];
    const previous = () => tokens[pos - 1];
    const atEnd = () => peek().type === 'EOF';
    const check = (type) => peek().type === type;
    const advance = () => tokens[pos++];

    function match(...types) {
      if (types.includes(peek().type)) { pos++; return true; }
      return false;
    }

    function node(kind, token, props) {
      return Object.assign({ kind, line: token.line, col: token.col }, props);
    }

    function describe(tok) {
      return tok.type === 'EOF' ? 'end of file' : `'${tok.lexeme}'`;
    }

    function fail(message, tok, hint) {
      const t = tok || peek();
      errors.push(new CompileError('Syntax', message, t.line, t.col, hint));
      throw new ParseError(message);
    }

    function expect(type, what, hint) {
      if (check(type)) return advance();
      return fail(`Expected ${what} but found ${describe(peek())}`, peek(), hint);
    }

    // A missing ';' is reported at the END of the previous token,
    // because that is where the programmer forgot it.
    function expectSemicolon(after) {
      if (check(';')) { advance(); return; }
      const p = previous();
      errors.push(new CompileError('Syntax', `Missing ';' after ${after}`,
        p.line, p.col + p.lexeme.length, `Found ${describe(peek())} instead`));
      throw new ParseError('missing ;');
    }

    // Skip tokens until we reach a point where parsing can safely restart.
    function synchronize(startPos) {
      if (pos === startPos) pos++;
      while (!atEnd()) {
        if (previous() && previous().type === ';') return;
        if (STATEMENT_START.includes(peek().type) || check('}')) return;
        pos++;
      }
    }

    // ---------- program & statements ----------
    function program() {
      const body = [];
      while (!atEnd() && errors.length < MAX_ERRORS) {
        const stmt = statementSafe();
        if (stmt) body.push(stmt);
      }
      return { kind: 'Program', line: 1, col: 1, body };
    }

    function statementSafe() {
      const start = pos;
      try {
        return statement();
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        synchronize(start);
        return null;
      }
    }

    function statement() {
      const t = peek();
      switch (t.type) {
        case 'NUMBER': case 'STRING': case 'BOOL': return declaration();
        case 'PRINT': return printStatement();
        case 'IF': return ifStatement();
        case 'WHILE': return whileStatement();
        case 'FIND': return findStatement();
        case '{': return block();
        case 'IDENTIFIER': return assignment();
        case 'ELSE':
          return fail("'ELSE' without a matching 'IF'", t);
        case 'WHERE': case 'SORT': case 'LIMIT': case 'SHOW': case 'BY':
          return fail(`'${t.lexeme}' can only be used inside a FIND query`, t,
            'Start the query with: FIND stocks ...');
        case '}':
          return fail("Unexpected '}' (there is no open '{' to close)", t);
        default:
          return fail(`Unexpected ${describe(t)} at the start of a statement`, t,
            'A statement starts with a type (number, string, bool), a variable name, PRINT, IF, WHILE, FIND or {');
      }
    }

    // number price = 120.5;
    function declaration() {
      const typeTok = advance();
      const nameTok = expect('IDENTIFIER', `a variable name after '${typeTok.lexeme}'`,
        'Example: number price = 100;');
      let init = null;
      if (match('=')) {
        init = expression();
      } else if (!check(';')) {
        fail(`Expected '=' or ';' after variable name '${nameTok.lexeme}' but found ${describe(peek())}`, peek());
      }
      expectSemicolon(`the declaration of '${nameTok.lexeme}'`);
      return node('VarDecl', typeTok, { varType: typeTok.type.toLowerCase(), name: nameTok.lexeme, init });
    }

    // price = price * 2;
    function assignment() {
      const nameTok = advance();
      if (check('(')) {
        fail(`A function call cannot be used as a statement`, nameTok,
          `Use its value instead, e.g. PRINT ${nameTok.lexeme}(...);`);
      }
      if (!match('=')) {
        let hint = '';
        const typo = suggest(nameTok.lexeme, ['number', 'string', 'bool', 'print', 'find', 'while']);
        if (typo && check('IDENTIFIER')) hint = `Did you mean '${typo}'?`;
        else if (check('==')) hint = "Use '=' to assign a value. '==' is only for comparing";
        fail(`Expected '=' after '${nameTok.lexeme}' but found ${describe(peek())}`, peek(), hint);
      }
      const value = expression();
      expectSemicolon(`the assignment to '${nameTok.lexeme}'`);
      return node('Assign', nameTok, { name: nameTok.lexeme, value });
    }

    // PRINT "Total:", total;
    function printStatement() {
      const kw = advance();
      const args = [expression()];
      while (match(',')) args.push(expression());
      expectSemicolon('PRINT');
      return node('Print', kw, { args });
    }

    // IF (cond) { ... } ELSE IF (cond) { ... } ELSE { ... }
    function ifStatement() {
      const kw = advance();
      expect('(', "'(' after IF", 'Example: IF (price > 100) { ... }');
      const condition = expression();
      expect(')', "')' after the IF condition");
      const thenBranch = block();
      let elseBranch = null;
      if (match('ELSE')) {
        elseBranch = check('IF') ? ifStatement() : block();
      }
      return node('If', kw, { condition, thenBranch, elseBranch });
    }

    // WHILE (cond) { ... }
    function whileStatement() {
      const kw = advance();
      expect('(', "'(' after WHILE", 'Example: WHILE (i < 10) { ... }');
      const condition = expression();
      expect(')', "')' after the WHILE condition");
      const body = block();
      return node('While', kw, { condition, body });
    }

    // { statement* }
    function block() {
      const open = expect('{', "'{' to start a block", 'IF, ELSE and WHILE bodies must be inside { }');
      const body = [];
      while (!check('}') && !atEnd() && errors.length < MAX_ERRORS) {
        const stmt = statementSafe();
        if (stmt) body.push(stmt);
      }
      if (!check('}')) {
        fail(`Missing '}' to close the block opened at line ${open.line}`, peek());
      }
      advance();
      return node('Block', open, { body });
    }

    // FIND stocks WHERE ... SORT BY ... DESC LIMIT ... SHOW ...;
    function findStatement() {
      const kw = advance();
      const ds = expect('IDENTIFIER', 'a dataset name after FIND', 'Example: FIND stocks WHERE pe < 10;');
      let where = null;
      let sort = null;
      let limit = null;
      let show = null;

      if (match('WHERE')) where = expression();
      if (match('SORT')) {
        expect('BY', "'BY' after SORT", 'Example: SORT BY pe ASC');
        const expr = expression();
        let dir = 'ASC';
        if (match('DESC')) dir = 'DESC';
        else match('ASC');
        sort = { expr, dir };
      }
      if (match('LIMIT')) limit = expression();
      if (match('SHOW')) {
        if (match('*')) {
          show = '*';
        } else {
          show = [expression()];
          while (match(',')) show.push(expression());
        }
      }

      if (['WHERE', 'SORT', 'LIMIT', 'SHOW'].includes(peek().type)) {
        fail(`'${peek().lexeme}' is in the wrong place or used twice`, peek(),
          'The clause order is: FIND stocks WHERE ... SORT BY ... LIMIT ... SHOW ...;');
      }
      expectSemicolon('the FIND query');
      return node('Find', kw, { dataset: ds.lexeme, datasetLine: ds.line, datasetCol: ds.col, where, sort, limit, show });
    }

    // ---------- expressions (lowest to highest precedence) ----------
    function expression() { return orExpr(); }

    function orExpr() {
      let left = andExpr();
      while (check('OR')) {
        const op = advance();
        left = node('Binary', op, { op: 'OR', left, right: andExpr() });
      }
      return left;
    }

    function andExpr() {
      let left = notExpr();
      while (check('AND')) {
        const op = advance();
        left = node('Binary', op, { op: 'AND', left, right: notExpr() });
      }
      return left;
    }

    function notExpr() {
      if (check('NOT')) {
        const op = advance();
        return node('Unary', op, { op: 'NOT', operand: notExpr() });
      }
      return comparison();
    }

    function comparison() {
      let left = additive();
      if (COMPARISON_OPS.includes(peek().type)) {
        const op = advance();
        left = node('Binary', op, { op: op.type, left, right: additive() });
        if (COMPARISON_OPS.includes(peek().type)) {
          fail('Comparisons cannot be chained', peek(), 'Use AND, e.g. pe > 5 AND pe < 10');
        }
      }
      return left;
    }

    function additive() {
      let left = term();
      while (check('+') || check('-')) {
        const op = advance();
        left = node('Binary', op, { op: op.type, left, right: term() });
      }
      return left;
    }

    function term() {
      let left = unary();
      while (check('*') || check('/') || check('%')) {
        const op = advance();
        left = node('Binary', op, { op: op.type, left, right: unary() });
      }
      return left;
    }

    function unary() {
      if (check('-')) {
        const op = advance();
        return node('Unary', op, { op: '-', operand: unary() });
      }
      return primary();
    }

    function primary() {
      const t = peek();
      if (match('NUM_LITERAL')) return node('Literal', t, { valueType: 'number', value: t.value, raw: t.lexeme });
      if (match('STR_LITERAL')) return node('Literal', t, { valueType: 'string', value: t.value, raw: t.lexeme });
      if (match('BOOL_LITERAL')) return node('Literal', t, { valueType: 'bool', value: t.value, raw: t.lexeme });

      if (match('IDENTIFIER')) {
        if (match('(')) {
          const args = [];
          if (!check(')')) {
            args.push(expression());
            while (match(',')) args.push(expression());
          }
          expect(')', `')' to close the call to ${t.lexeme}()`);
          return node('Call', t, { name: t.lexeme, args });
        }
        return node('Ident', t, { name: t.lexeme });
      }

      if (match('(')) {
        const inner = expression();
        expect(')', "')' to close '('", `The '(' was opened at line ${t.line}, column ${t.col}`);
        inner.parens = true;
        return inner;
      }

      if (check('=')) fail("Unexpected '='", t, "Use '==' to compare two values");
      return fail(`Expected a value or expression but found ${describe(t)}`, t);
    }

    const ast = program();
    return { ast, errors };
  }

  // ---------- turn an expression AST back into readable text ----------
  const PRECEDENCE = { OR: 1, AND: 2, NOT: 3, '==': 4, '!=': 4, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

  function precOf(e) {
    if (e.kind === 'Binary') return PRECEDENCE[e.op];
    if (e.kind === 'Unary') return e.op === 'NOT' ? 3 : 7;
    return 8;
  }

  function formatNumber(v) {
    if (Number.isInteger(v)) return String(v);
    return String(Math.round(v * 1e6) / 1e6);
  }

  function exprToString(e) {
    if (!e) return '';
    switch (e.kind) {
      case 'Literal':
        if (e.raw !== undefined) return e.raw;
        if (e.valueType === 'string') return JSON.stringify(e.value);
        if (e.valueType === 'number') return formatNumber(e.value);
        return String(e.value);
      case 'Ident': return e.name;
      case 'Call': return `${e.name}(${e.args.map(exprToString).join(', ')})`;
      case 'Unary': {
        const inner = exprToString(e.operand);
        const wrap = precOf(e.operand) < precOf(e);
        const text = wrap ? `(${inner})` : inner;
        return e.op === 'NOT' ? `NOT ${text}` : `-${text}`;
      }
      case 'Binary': {
        const p = PRECEDENCE[e.op];
        let l = exprToString(e.left);
        let r = exprToString(e.right);
        if (precOf(e.left) < p) l = `(${l})`;
        if (precOf(e.right) <= p) r = `(${r})`;
        return `${l} ${e.op} ${r}`;
      }
      default: return '?';
    }
  }

  P.parse = parse;
  P.exprToString = exprToString;
  P.formatNumber = formatNumber;
})(typeof window !== 'undefined' ? window : globalThis);
