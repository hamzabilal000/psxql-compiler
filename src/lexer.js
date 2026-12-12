/*
 * PSXQL Compiler - lexer.js   (PHASE 1: LEXICAL ANALYSIS)
 * --------------------------------------------------------------
 * Reads the source code character by character and groups the
 * characters into tokens. Each token gets a category:
 *
 *   KEYWORD     number, string, bool, PRINT, IF, ELSE, WHILE, FIND, WHERE ...
 *   IDENTIFIER  variable names, field names, function names
 *   OPERATOR    + - * / % = == != < > <= >= AND OR NOT
 *   CONSTANT    numbers (25, 12.5, 5M), strings ("Cement"), booleans (true)
 *   SEPARATOR   ( ) { } , ;
 *
 * Comments and whitespace are skipped. Lexical errors (bad characters,
 * bad numbers, unclosed strings ...) are collected, and scanning
 * continues so that all lexical errors are reported at once.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const { CompileError, LANGUAGE } = P;

  class Token {
    constructor(category, type, lexeme, value, line, col) {
      this.category = category; // KEYWORD | IDENTIFIER | OPERATOR | CONSTANT | SEPARATOR | EOF
      this.type = type;         // e.g. 'FIND', 'IDENTIFIER', '==', 'NUM_LITERAL', ';'
      this.lexeme = lexeme;     // exact text from the source
      this.value = value;       // value of a constant (number / string / bool)
      this.line = line;
      this.col = col;
    }
  }

  const isDigit = (c) => c !== undefined && c >= '0' && c <= '9';
  const isLetter = (c) => c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'));
  const isIdChar = (c) => isLetter(c) || isDigit(c) || c === '_';

  function tokenize(source) {
    const tokens = [];
    const errors = [];
    let i = 0;
    let line = 1;
    let col = 1;

    const peek = (offset = 0) => source[i + offset];
    const atEnd = () => i >= source.length;

    function advance() {
      const ch = source[i++];
      if (ch === '\n') { line++; col = 1; } else { col++; }
      return ch;
    }

    function error(message, l, c, hint) {
      errors.push(new CompileError('Lexical', message, l, c, hint));
    }

    function add(category, type, lexeme, value, l, c) {
      tokens.push(new Token(category, type, lexeme, value, l, c));
    }

    // ---------- numbers: 25  12.75  5K  2.5M ----------
    function scanNumber(l, c) {
      let text = '';
      while (isDigit(peek())) text += advance();

      if (peek() === '.') {
        if (isDigit(peek(1))) {
          text += advance();
          while (isDigit(peek())) text += advance();
        } else {
          text += advance();
          error(`Invalid number '${text}'`, l, c, 'A digit must come after the decimal point, e.g. 12.0');
          return;
        }
      }

      // A second decimal point, e.g. 12.5.3
      if (peek() === '.' && isDigit(peek(1))) {
        while (peek() === '.' || isDigit(peek())) text += advance();
        error(`Invalid number '${text}' (it has more than one decimal point)`, l, c);
        return;
      }

      let value = parseFloat(text);
      const s = peek();
      if (s !== undefined && 'kKmMbB'.includes(s) && !isIdChar(peek(1))) {
        text += advance();
        value = Math.round(value * LANGUAGE.numberSuffixes[s.toLowerCase()] * 1e6) / 1e6;
      } else if (isIdChar(s)) {
        while (isIdChar(peek())) text += advance();
        error(`Invalid number '${text}'`, l, c,
          'Names cannot start with a digit. Allowed number suffixes are K, M and B (e.g. 5M)');
        return;
      }
      add('CONSTANT', 'NUM_LITERAL', text, value, l, c);
    }

    // ---------- identifiers, keywords, AND/OR/NOT, true/false ----------
    function scanWord(l, c) {
      let text = '';
      while (isIdChar(peek())) text += advance();
      const lower = text.toLowerCase();

      if (LANGUAGE.keywords.includes(lower)) {
        add('KEYWORD', lower.toUpperCase(), text, null, l, c);
      } else if (LANGUAGE.wordOperators.includes(lower)) {
        add('OPERATOR', lower.toUpperCase(), text, null, l, c);
      } else if (LANGUAGE.booleans.includes(lower)) {
        add('CONSTANT', 'BOOL_LITERAL', text, lower === 'true', l, c);
      } else {
        if (text.length > LANGUAGE.maxIdentifierLength) {
          error(`Identifier '${text.slice(0, 12)}...' is too long (${text.length} characters)`, l, c,
            `The maximum length is ${LANGUAGE.maxIdentifierLength} characters`);
        }
        add('IDENTIFIER', 'IDENTIFIER', text, null, l, c);
      }
    }

    // ---------- strings: "Cement" ----------
    function scanString(l, c) {
      advance(); // opening quote
      let value = '';
      let raw = '"';
      while (true) {
        const ch = peek();
        if (ch === undefined || ch === '\n') {
          error('Unterminated string: missing closing quote (")', l, c, 'A string must end on the same line it starts');
          return;
        }
        if (ch === '"') {
          raw += advance();
          break;
        }
        if (ch === '\\') {
          raw += advance();
          const e = peek();
          const map = { n: '\n', t: '\t', '"': '"', '\\': '\\' };
          if (e !== undefined && map[e] !== undefined) {
            raw += advance();
            value += map[e];
          } else {
            error(`Invalid escape sequence '\\${e === undefined ? '' : e}' in string`, line, col - 1,
              'Allowed escapes are \\" \\\\ \\n \\t');
            if (e !== undefined && e !== '\n') raw += advance();
          }
          continue;
        }
        raw += advance();
        value += ch;
      }
      add('CONSTANT', 'STR_LITERAL', raw, value, l, c);
    }

    // ---------- main loop ----------
    while (!atEnd()) {
      const ch = peek();
      const l = line;
      const c = col;

      // whitespace
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { advance(); continue; }

      // comments
      if (ch === '/' && peek(1) === '/') {
        while (!atEnd() && peek() !== '\n') advance();
        continue;
      }
      if (ch === '/' && peek(1) === '*') {
        advance(); advance();
        let closed = false;
        while (!atEnd()) {
          if (peek() === '*' && peek(1) === '/') { advance(); advance(); closed = true; break; }
          advance();
        }
        if (!closed) error("Unterminated comment: '/*' has no matching '*/'", l, c);
        continue;
      }

      if (isDigit(ch)) { scanNumber(l, c); continue; }
      if (isLetter(ch)) { scanWord(l, c); continue; }
      if (ch === '"') { scanString(l, c); continue; }

      if (ch === '_') {
        let text = '';
        while (isIdChar(peek())) text += advance();
        error(`Invalid identifier '${text}'`, l, c, 'Names must start with a letter, not "_"');
        continue;
      }

      // two-character operators
      const two = ch + (peek(1) || '');
      if (['==', '!=', '<=', '>='].includes(two)) {
        advance(); advance();
        add('OPERATOR', two, two, null, l, c);
        continue;
      }

      // one-character operators
      if ('+-*/%=<>'.includes(ch)) {
        advance();
        add('OPERATOR', ch, ch, null, l, c);
        continue;
      }

      // separators
      if ('(){},;'.includes(ch)) {
        advance();
        add('SEPARATOR', ch, ch, null, l, c);
        continue;
      }

      // anything else is an error - give a helpful hint for common mistakes
      advance();
      const hints = {
        '!': "Use NOT for 'not', or '!=' for 'not equal'",
        '&': 'Use the word AND instead of & or &&',
        '|': 'Use the word OR instead of | or ||',
        "'": 'Strings use double quotes, e.g. "Cement"',
        '[': 'PSXQL has no arrays',
        ']': 'PSXQL has no arrays',
        ':': 'Statements end with ;',
        '.': 'A number cannot start with a dot, write 0.5 instead of .5'
      };
      if ((ch === '&' && peek() === '&') || (ch === '|' && peek() === '|')) advance();
      error(`Unexpected character '${ch}'`, l, c, hints[ch] || 'This character is not part of PSXQL');
    }

    tokens.push(new Token('EOF', 'EOF', '', null, line, col));
    return { tokens, errors };
  }

  P.Token = Token;
  P.tokenize = tokenize;
})(typeof window !== 'undefined' ? window : globalThis);
