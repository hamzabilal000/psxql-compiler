/*
 * PSXQL Compiler - compiler.js   (the compiler driver)
 * --------------------------------------------------------------
 * Runs all phases in order. If a phase finds errors, compilation
 * stops there and the errors of that phase are reported.
 *
 *   source ─► Lexical ─► Syntax ─► Semantic ─► Optimization ─► ICG ─► Execution
 *             tokens     AST       typed AST    optimized AST   TAC    output
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});

  const PHASES = ['lexical', 'syntax', 'semantic', 'optimization', 'icg', 'execution'];
  const PHASE_TITLES = {
    lexical: 'Lexical Analysis',
    syntax: 'Syntax Analysis',
    semantic: 'Semantic Analysis',
    optimization: 'Code Optimization',
    icg: 'Intermediate Code',
    execution: 'Execution'
  };

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function compile(source, options) {
    const opts = Object.assign({ execute: true, data: P.DATA }, options || {});
    const result = { phases: {}, errors: [], warnings: [], stoppedAt: null, success: false };

    function run(name, fn) {
      const t0 = now();
      const out = fn();
      out.ms = now() - t0;
      out.ok = !out.errors || out.errors.length === 0;
      result.phases[name] = out;
      if (out.warnings) result.warnings.push(...out.warnings);
      if (!out.ok) {
        result.errors.push(...out.errors);
        result.stoppedAt = name;
      }
      return out;
    }

    const lex = run('lexical', () => P.tokenize(source));
    if (!lex.ok) return result;

    const syn = run('syntax', () => P.parse(lex.tokens));
    if (!syn.ok) return result;

    const sem = run('semantic', () => P.analyze(syn.ast));
    if (!sem.ok) return result;

    const opt = run('optimization', () => P.optimize(sem.ast));
    if (!opt.ok) return result;

    const icg = run('icg', () => {
      const g = P.generateTAC(opt.ast);
      g.text = P.tacListing(g.quads);
      g.errors = [];
      return g;
    });

    if (opts.execute) {
      run('execution', () => P.execute(icg.quads, opts.data));
      if (result.stoppedAt) return result;
    }

    result.success = true;
    return result;
  }

  P.compile = compile;
  P.PHASES = PHASES;
  P.PHASE_TITLES = PHASE_TITLES;
})(typeof window !== 'undefined' ? window : globalThis);
