/*
 * PSXQL Compiler - errors.js
 * --------------------------------------------------------------
 * Shared error classes used by every phase of the compiler, and a
 * small "did you mean ...?" helper for friendly error messages.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});

  /**
   * One error found by a compiler phase.
   * phase   : 'Lexical' | 'Syntax' | 'Semantic' | 'Optimization' | 'Runtime'
   * message : what went wrong (plain English)
   * line/col: where it went wrong in the source code
   * hint    : optional advice on how to fix it
   */
  class CompileError {
    constructor(phase, message, line, col, hint) {
      this.phase = phase;
      this.message = message;
      this.line = line || 0;
      this.col = col || 0;
      this.hint = hint || '';
      this.severity = 'error';
    }

    toString() {
      const where = this.line ? `Line ${this.line}, Col ${this.col}` : 'Program';
      const hint = this.hint ? `\n      Hint: ${this.hint}` : '';
      return `${this.severity === 'error' ? 'ERROR' : 'WARNING'} [${this.phase}] ${where}: ${this.message}${hint}`;
    }
  }

  /** A warning does not stop compilation, but is shown to the user. */
  class CompileWarning extends CompileError {
    constructor(phase, message, line, col, hint) {
      super(phase, message, line, col, hint);
      this.severity = 'warning';
    }
  }

  /** Edit distance between two words (used for spelling suggestions). */
  function levenshtein(a, b) {
    const dp = [];
    for (let i = 0; i <= a.length; i++) {
      dp[i] = [i];
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = i === 0 ? j : Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
    }
    return dp[a.length][b.length];
  }

  /** Returns the closest name from candidates, or null if nothing is close. */
  function suggest(name, candidates) {
    let best = null;
    let bestDistance = Infinity;
    for (const c of candidates) {
      const d = levenshtein(name.toLowerCase(), String(c).toLowerCase());
      if (d < bestDistance) {
        bestDistance = d;
        best = c;
      }
    }
    const allowed = Math.max(1, Math.floor(name.length / 3));
    return bestDistance <= allowed ? best : null;
  }

  P.CompileError = CompileError;
  P.CompileWarning = CompileWarning;
  P.suggest = suggest;
})(typeof window !== 'undefined' ? window : globalThis);
