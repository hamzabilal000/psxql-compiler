/*
 * PSXQL Compiler - language.js
 * --------------------------------------------------------------
 * The "specification" of the PSXQL language in one place:
 * keywords, operators, separators, stock fields, built-in functions
 * and the grammar. Every other phase reads from here.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});

  const LANGUAGE = {
    name: 'PSXQL',
    fullName: 'PSX Query Language',
    fileExtension: '.psxq',

    // Reserved words (case-insensitive: FIND, find and Find are the same)
    keywords: ['number', 'string', 'bool', 'print', 'if', 'else', 'while',
      'find', 'where', 'sort', 'by', 'asc', 'desc', 'limit', 'show'],

    // Logical operators written as words
    wordOperators: ['and', 'or', 'not'],

    // Boolean constants
    booleans: ['true', 'false'],

    // Symbolic operators (two-character ones are checked first)
    operators: ['==', '!=', '<=', '>=', '+', '-', '*', '/', '%', '=', '<', '>'],

    separators: ['(', ')', '{', '}', ',', ';'],

    // Number suffixes: 5K = 5,000   2.5M = 2,500,000   1B = 1,000,000,000
    numberSuffixes: { k: 1e3, m: 1e6, b: 1e9 },

    maxIdentifierLength: 32,

    dataTypes: ['number', 'string', 'bool'],

    // The only dataset that can be queried with FIND
    datasets: ['stocks'],

    // Fields of each stock row and their data types
    fields: {
      symbol: 'string',
      name: 'string',
      sector: 'string',
      open: 'number',
      high: 'number',
      low: 'number',
      close: 'number',
      volume: 'number',
      pe: 'number',
      eps: 'number',
      dividend_yield: 'number',
      market_cap: 'number'
    },

    fieldDescriptions: {
      symbol: 'Ticker symbol, e.g. "LUCK"',
      name: 'Company name',
      sector: 'Sector, e.g. "Cement", "Banks"',
      open: 'Latest opening price (Rs.)',
      high: 'Latest day high (Rs.)',
      low: 'Latest day low (Rs.)',
      close: 'Latest closing price (Rs.)',
      volume: 'Latest day traded volume (shares)',
      pe: 'Price-to-earnings ratio',
      eps: 'Earnings per share (Rs.)',
      dividend_yield: 'Dividend yield (%)',
      market_cap: 'Market capitalisation (Rs. billion)'
    },

    // Fields that have 60 days of history (used by sma, change, max, min)
    seriesFields: ['open', 'high', 'low', 'close', 'volume'],

    historyDays: 60,

    defaultShowColumns: ['symbol', 'sector', 'close'],

    // Built-in functions.
    //   params : 'number' = any number expression, 'series' = a price series field
    //   rowOnly: true means it needs a stock row, so it only works inside FIND
    functions: {
      abs:    { min: 1, max: 1, params: ['number'], returns: 'number', rowOnly: false, description: 'abs(x) - absolute value of x' },
      round:  { min: 1, max: 2, params: ['number', 'number'], returns: 'number', rowOnly: false, description: 'round(x, d) - round x to d decimal places (d is optional)' },
      sma:    { min: 2, max: 2, params: ['series', 'number'], returns: 'number', rowOnly: true, maxPeriod: 60, description: 'sma(close, n) - simple moving average of the last n days' },
      change: { min: 2, max: 2, params: ['series', 'number'], returns: 'number', rowOnly: true, maxPeriod: 59, description: 'change(close, n) - percentage change over the last n days' },
      max:    { min: 2, max: 2, params: ['series', 'number'], returns: 'number', rowOnly: true, maxPeriod: 60, description: 'max(high, n) - highest value in the last n days' },
      min:    { min: 2, max: 2, params: ['series', 'number'], returns: 'number', rowOnly: true, maxPeriod: 60, description: 'min(low, n) - lowest value in the last n days' }
    }
  };

  // The grammar in EBNF. Shown in the UI and in the report.
  LANGUAGE.grammar = String.raw`program      → statement* EOF

statement    → declaration
             | assignment
             | printStmt
             | ifStmt
             | whileStmt
             | findStmt
             | block

declaration  → type IDENTIFIER ( "=" expression )? ";"
type         → "number" | "string" | "bool"
assignment   → IDENTIFIER "=" expression ";"
printStmt    → "PRINT" expression ( "," expression )* ";"
ifStmt       → "IF" "(" expression ")" block ( "ELSE" ( ifStmt | block ) )?
whileStmt    → "WHILE" "(" expression ")" block
block        → "{" statement* "}"

findStmt     → "FIND" IDENTIFIER whereClause? sortClause?
               limitClause? showClause? ";"
whereClause  → "WHERE" expression
sortClause   → "SORT" "BY" expression ( "ASC" | "DESC" )?
limitClause  → "LIMIT" expression
showClause   → "SHOW" ( "*" | expression ( "," expression )* )

expression   → orExpr
orExpr       → andExpr ( "OR" andExpr )*
andExpr      → notExpr ( "AND" notExpr )*
notExpr      → "NOT" notExpr | comparison
comparison   → additive ( compOp additive )?
compOp       → "==" | "!=" | "<" | ">" | "<=" | ">="
additive     → term ( ( "+" | "-" ) term )*
term         → unary ( ( "*" | "/" | "%" ) unary )*
unary        → "-" unary | primary
primary      → NUMBER | STRING | "true" | "false"
             | IDENTIFIER
             | IDENTIFIER "(" arguments? ")"
             | "(" expression ")"
arguments    → expression ( "," expression )*`;

  LANGUAGE.tokenRules = String.raw`IDENTIFIER → letter ( letter | digit | "_" )*        (max 32 characters)
NUMBER     → digit+ ( "." digit+ )? ( "K" | "M" | "B" )?
             e.g. 25   12.75   5K = 5000   2.5M = 2500000   1B
STRING     → '"' ( any character except '"' or newline | escape )* '"'
             escapes: \"  \\  \n  \t
BOOLEAN    → "true" | "false"
COMMENT    → "//" to end of line   |   "/*" ... "*/"   (ignored)
WHITESPACE → space, tab, newline                       (ignored)`;

  P.LANGUAGE = LANGUAGE;
})(typeof window !== 'undefined' ? window : globalThis);
