# PSXQL Mini Compiler

**PSXQL (PSX Query Language)** is a small programming language for screening stocks on the
Pakistan Stock Exchange. This project is a complete mini compiler for it, written from scratch
in plain JavaScript (no libraries, no parser generators).

- **Course:** CSC-441 Compiler Construction, Semester Project
- **Student:** Hamza Bilal (FA23-BCS-233), BSCS 7B, COMSATS University Islamabad, Vehari Campus

```
// Find cheap, liquid cement stocks
number maxPE = 10;
number minVolume = 1M;

FIND stocks
WHERE sector == "Cement" AND pe < maxPE AND volume > minVolume
SORT BY pe ASC
SHOW symbol, name, close, pe, volume;
```

---

## How to run

**1. Web interface (recommended for the demo)**
Open `index.html` in Chrome, Edge or Firefox. No installation or internet is needed.
You can also open `dist/psxql-compiler.html`, which is the same app in one single file.

The page has three steps, from top to bottom:

1. **Your code** - pick an example from the menu (working programs and programs with mistakes), or type your own. Press **Run** (or `Ctrl+Enter`).
2. **Result** - shows the output tables and printed messages, or a list of mistakes in plain words with the line number and how to fix it. Click a mistake to jump to its line.
3. **How the compiler processed your code** - the 6 phases are shown as stations on a line (green = passed, red = stopped here). Click a phase to see what it did: tokens, parse tree, symbol table, optimizations, three-address code, and final variable values.

At the bottom, the **PSXQL quick guide** lists the syntax, stock fields and functions.

**2. Command line (needs Node.js)**

```
node cli.js examples/02_value_screener.psxq
node cli.js examples/02_value_screener.psxq --tokens --tac
```

**3. Run all tests**

```
node tests/run-tests.js
```

This compiles every program in `examples/` and checks the result (15 programs: 6 valid, 9 invalid).

---

## Compiler phases

| # | Phase | File | What it does |
|---|-------|------|--------------|
| 1 | Lexical analysis | `src/lexer.js` | Splits code into tokens: keywords, identifiers, operators, constants, separators. Reports bad characters, bad numbers, unclosed strings and comments. |
| 2 | Syntax analysis | `src/parser.js` | Recursive descent parser. Checks the grammar and builds the AST. Uses panic-mode recovery to report many syntax errors at once. |
| 3 | Semantic analysis | `src/semantic.js`, `src/symbol-table.js` | Scoped symbol table. Checks declarations, redeclarations, data types, field and function use. Warns about unused variables. |
| 4 | Code optimization | `src/optimizer.js` | Constant folding, algebraic and boolean simplification, dead code elimination, useless filter removal. Detects division by a constant 0. |
| 5 | Intermediate code | `src/icg.js` | Generates three-address code, stored as quadruples (op, arg1, arg2, result). |
| 6 | Execution | `src/vm.js` | A small virtual machine runs the three-address code on the sample stock data. Reports runtime errors. |

`src/compiler.js` runs the phases in order and stops at the first phase that has errors.

---

## Project structure

```
psxql-compiler/
├── index.html              web interface
├── css/style.css           interface styles
├── cli.js                  command-line compiler
├── src/
│   ├── errors.js           error classes + "did you mean" suggestions
│   ├── language.js         keywords, operators, fields, functions, grammar
│   ├── lexer.js            Phase 1
│   ├── parser.js           Phase 2
│   ├── symbol-table.js     scoped symbol table
│   ├── semantic.js         Phase 3
│   ├── optimizer.js        Phase 4
│   ├── icg.js              Phase 5
│   ├── vm.js               Phase 6
│   ├── data.js             sample PSX dataset (made-up prices)
│   ├── compiler.js         runs all phases
│   ├── examples.js         examples for the UI (generated)
│   └── ui.js               interface logic
├── examples/               test programs (.psxq)
├── tests/run-tests.js      automatic tests
├── tools/                  build helpers
├── docs/language-guide.md  PSXQL language guide
└── dist/                   single-file version of the app
```

---

## The PSXQL language (short guide)

See `docs/language-guide.md` for the full guide and grammar.

| Feature | Example |
|---------|---------|
| Data types | `number`, `string`, `bool` |
| Declaration | `number price = 120.5;` |
| Number suffixes | `5K` = 5,000 &nbsp; `2.5M` = 2,500,000 &nbsp; `1B` = 1,000,000,000 |
| Assignment | `price = price * 2;` |
| Print | `PRINT "Total:", total;` |
| If / Else | `IF (x > 5) { ... } ELSE IF (x > 0) { ... } ELSE { ... }` |
| While | `WHILE (i < 10) { i = i + 1; }` |
| Query | `FIND stocks WHERE ... SORT BY ... DESC LIMIT 5 SHOW symbol, close;` |
| Operators | `+ - * / %`, `== != < > <= >=`, `AND OR NOT` |
| Comments | `// one line` and `/* many lines */` |
| Stock fields | `symbol name sector open high low close volume pe eps dividend_yield market_cap` |
| Functions | `sma(close, n)`, `change(close, n)`, `max(high, n)`, `min(low, n)`, `abs(x)`, `round(x, d)` |

> **Note:** The company names and sectors in `src/data.js` are real, but all prices, volumes and
> ratios are made up for demonstration. They are not live market data.

---

## Viva notes (quick revision)

**What is a token?** The smallest meaningful unit of code, for example `FIND`, `pe`, `<`, `10`, `;`.
The lexer reads characters and groups them into tokens.

**Why recursive descent?** It is easy to write by hand. Each grammar rule becomes one function
(`ifStatement()`, `expression()`, `term()` ...). Operator precedence comes from the order of the
rules: `orExpr → andExpr → notExpr → comparison → additive → term → unary → primary`.
The grammar has no left recursion, so it works with recursive descent.

**How does error recovery work?** Panic mode. After a syntax error the parser skips tokens until
the next `;` or the start of a new statement, then continues. So it can report many errors at once.

**What does the symbol table store?** Name, type, scope, line of declaration, a unique TAC name,
and how many times the variable is read and written. Each `{ }` block opens a new scope.

**What is three-address code?** Code where each instruction has at most one operator and three
addresses, for example `t3 = t1 < t2`. It is stored as quadruples (op, arg1, arg2, result).

**How is AND translated?** With short-circuit jumps: if the left side is false, the right side is
not evaluated (`ifFalse t1 goto L2`).

**How does FIND become TAC?** It becomes a loop over all stock rows. For each row the WHERE
condition is tested; matching rows are added to a result list; then the list is sorted, limited
and displayed.

**Which optimizations are done?** Constant folding (`2 * 250K` → `500000`), algebraic
simplification (`x * 1` → `x`), boolean simplification (`true AND c` → `c`), dead code
elimination (`IF (false) {...}` is removed), useless filter removal (`WHERE true`).

**What is the difference between a semantic error and a runtime error?** A semantic error is
found before running, by looking at the code (for example a type mismatch). A runtime error can
only be found while running (for example dividing by a variable that is 0).
