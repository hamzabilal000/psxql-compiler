# PSXQL Language Guide

PSXQL (PSX Query Language) is a small, statically typed language for screening stocks. A program is a list of statements. Each statement ends with `;` (except IF, WHILE and blocks).

## 1. Tokens

```
IDENTIFIER → letter ( letter | digit | "_" )*        (max 32 characters)
NUMBER     → digit+ ( "." digit+ )? ( "K" | "M" | "B" )?
             e.g. 25   12.75   5K = 5000   2.5M = 2500000   1B
STRING     → '"' ( any character except '"' or newline | escape )* '"'
             escapes: \"  \\  \n  \t
BOOLEAN    → "true" | "false"
COMMENT    → "//" to end of line   |   "/*" ... "*/"   (ignored)
WHITESPACE → space, tab, newline                       (ignored)
```

**Keywords** (case-insensitive): `NUMBER`, `STRING`, `BOOL`, `PRINT`, `IF`, `ELSE`, `WHILE`, `FIND`, `WHERE`, `SORT`, `BY`, `ASC`, `DESC`, `LIMIT`, `SHOW`

**Operators:** `==` `!=` `<=` `>=` `+` `-` `*` `/` `%` `=` `<` `>` `AND` `OR` `NOT`

**Separators:** `(` `)` `{` `}` `,` `;`

**Constants:** numbers (`25`, `12.75`, `5M`), strings (`"Cement"`), booleans (`true`, `false`)

## 2. Grammar (EBNF)

```
program      → statement* EOF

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
arguments    → expression ( "," expression )*
```

## 3. Data types and type rules

| Expression | Allowed types | Result |
|---|---|---|
| `a + b` | number + number | number |
| `a + b` | string + any (text joining) | string |
| `a - b`, `a * b`, `a / b`, `a % b` | number, number | number |
| `a < b`, `>`, `<=`, `>=` | number, number | bool |
| `a == b`, `a != b` | same type on both sides | bool |
| `a AND b`, `a OR b` | bool, bool | bool |
| `NOT a` | bool | bool |
| `-a` | number | number |

Conditions of IF, WHILE and WHERE must be `bool`. LIMIT must be a positive whole number. A variable declared without a value gets a default (`0`, `""`, `false`).

## 4. Stock fields (only inside FIND, read-only)

| Field | Type | Meaning |
|---|---|---|
| `symbol` | string | Ticker symbol, e.g. "LUCK" |
| `name` | string | Company name |
| `sector` | string | Sector, e.g. "Cement", "Banks" |
| `open` | number | Latest opening price (Rs.) |
| `high` | number | Latest day high (Rs.) |
| `low` | number | Latest day low (Rs.) |
| `close` | number | Latest closing price (Rs.) |
| `volume` | number | Latest day traded volume (shares) |
| `pe` | number | Price-to-earnings ratio |
| `eps` | number | Earnings per share (Rs.) |
| `dividend_yield` | number | Dividend yield (%) |
| `market_cap` | number | Market capitalisation (Rs. billion) |

The fields `open`, `high`, `low`, `close`, `volume` also have 60 days of history, used by the history functions.

## 5. Built-in functions

| Function | Where it can be used | Meaning |
|---|---|---|
| `abs(x)` | anywhere | absolute value of x |
| `round(x, d)` | anywhere | round x to d decimal places (d is optional) |
| `sma(close, n)` | inside FIND only | simple moving average of the last n days |
| `change(close, n)` | inside FIND only | percentage change over the last n days |
| `max(high, n)` | inside FIND only | highest value in the last n days |
| `min(low, n)` | inside FIND only | lowest value in the last n days |

## 6. Scope rules

Every `{ }` block opens a new scope. A variable is visible from its declaration to the end of its block. The same name can be declared again in an inner block (it hides the outer one), but not twice in the same block. Variable names cannot be the same as a stock field, a function or the dataset name.

## 7. Semantic errors detected

- Variable not declared (with a "Did you mean ...?" suggestion)
- Variable declared twice in the same scope
- Type mismatch in a declaration or assignment
- Wrong operand types for an operator
- IF / WHILE / WHERE condition is not a bool
- Stock field used outside FIND, or assigned to
- Unknown field, unknown function, unknown dataset
- Wrong number or type of function arguments
- History function (sma, change, max, min) used outside FIND, or with a period outside 1 to 60
- LIMIT that is not a positive whole number
- Variable named like a field, function or dataset
- Warning: variable declared but never used
