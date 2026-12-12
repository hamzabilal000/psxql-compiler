/*
 * PSXQL Compiler - symbol-table.js
 * --------------------------------------------------------------
 * A scoped symbol table. Each block { } opens a new scope, so a
 * variable declared inside a block is not visible outside it.
 *
 * Lookup searches from the innermost scope outwards. A name may be
 * declared again in an inner scope (shadowing), but not twice in
 * the same scope.
 *
 * Every symbol gets a unique "irName" used in the three-address code,
 * so that two different variables called x become x and x_1.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});

  class SymbolTable {
    constructor() {
      this.scopes = [];        // stack of active scopes
      this.allSymbols = [];    // every symbol ever declared (for display)
      this.scopeCounter = 0;
      this.nameCount = {};
      this.enterScope(1);
    }

    enterScope(line) {
      const id = this.scopeCounter++;
      this.scopes.push({
        id,
        label: id === 0 ? 'global' : `block #${id} (line ${line})`,
        symbols: new Map()
      });
    }

    exitScope() {
      this.scopes.pop();
    }

    get currentScope() {
      return this.scopes[this.scopes.length - 1];
    }

    get level() {
      return this.scopes.length - 1;
    }

    /** Declare a new variable. Returns { symbol } or { existing } if it is a duplicate. */
    declare(name, type, line, col) {
      const scope = this.currentScope;
      if (scope.symbols.has(name)) {
        return { existing: scope.symbols.get(name) };
      }
      const count = this.nameCount[name] || 0;
      this.nameCount[name] = count + 1;
      const symbol = {
        name,
        type,
        line,
        col,
        scope: scope.label,
        level: this.level,
        irName: count === 0 ? name : `${name}_${count}`,
        initialized: false,
        uses: 0,
        assignments: 0
      };
      scope.symbols.set(name, symbol);
      this.allSymbols.push(symbol);
      return { symbol };
    }

    /** Find a variable, searching from the innermost scope outwards. */
    lookup(name) {
      for (let i = this.scopes.length - 1; i >= 0; i--) {
        const s = this.scopes[i].symbols.get(name);
        if (s) return s;
      }
      return null;
    }

    /** All names visible right now (for "did you mean" suggestions). */
    visibleNames() {
      const names = new Set();
      for (const scope of this.scopes) {
        for (const name of scope.symbols.keys()) names.add(name);
      }
      return [...names];
    }
  }

  P.SymbolTable = SymbolTable;
})(typeof window !== 'undefined' ? window : globalThis);
