/*
 * PSXQL Compiler - data.js
 * --------------------------------------------------------------
 * SAMPLE dataset of 30 PSX-listed companies used when running
 * PSXQL programs. The company names and sectors are real, but the
 * PRICES, VOLUMES and RATIOS ARE MADE UP FOR DEMONSTRATION ONLY and
 * are not live market data.
 *
 * 60 days of price history are generated with a fixed random seed,
 * so every run gives the same results (important for testing).
 * To use real data, replace BASE with real values and history.
 */
(function (root) {
  'use strict';
  const P = (root.PSXQL = root.PSXQL || {});
  const DAYS = P.LANGUAGE.historyDays;

  // symbol, company name, sector, latest close, P/E, dividend yield %, avg volume, trend (daily drift)
  const BASE = [
    ['OGDC',  'Oil & Gas Development Co.',    'Oil & Gas',   215.40,  4.1, 7.2,  9.5e6,  0.004],
    ['PPL',   'Pakistan Petroleum Ltd.',       'Oil & Gas',   168.25,  4.6, 5.9,  8.1e6,  0.003],
    ['MARI',  'Mari Energies Ltd.',            'Oil & Gas',   612.80,  9.8, 4.1,  1.2e6,  0.002],
    ['POL',   'Pakistan Oilfields Ltd.',       'Oil & Gas',   585.10,  7.9, 11.6, 0.6e6, -0.001],
    ['MCB',   'MCB Bank Ltd.',                 'Banks',       298.60,  6.2, 10.9, 1.8e6,  0.002],
    ['HBL',   'Habib Bank Ltd.',               'Banks',       236.90,  4.8, 7.8,  3.4e6,  0.003],
    ['UBL',   'United Bank Ltd.',              'Banks',       355.20,  5.9, 9.6,  2.2e6,  0.004],
    ['MEBL',  'Meezan Bank Ltd.',              'Banks',       402.75,  6.8, 8.3,  2.0e6,  0.003],
    ['BAHL',  'Bank AL Habib Ltd.',            'Banks',       156.30,  5.1, 9.9,  1.1e6,  0.001],
    ['NBP',   'National Bank of Pakistan',     'Banks',       118.45,  3.7, 0.0,  12.4e6, 0.006],
    ['LUCK',  'Lucky Cement Ltd.',             'Cement',     1098.50, 11.2, 1.6,  0.9e6,  0.005],
    ['DGKC',  'D.G. Khan Cement Co.',          'Cement',      174.80, 13.5, 0.0,  6.7e6,  0.007],
    ['MLCF',  'Maple Leaf Cement Factory',     'Cement',       92.15,  8.7, 0.0,  14.9e6, 0.006],
    ['KOHC',  'Kohat Cement Co.',              'Cement',      412.30,  7.4, 2.4,  0.7e6,  0.002],
    ['FCCL',  'Fauji Cement Co.',              'Cement',       48.60,  7.9, 3.1,  18.2e6, 0.004],
    ['CHCC',  'Cherat Cement Co.',             'Cement',      286.90,  6.9, 2.8,  0.8e6, -0.002],
    ['ENGRO', 'Engro Holdings Ltd.',           'Fertilizer',  455.70, 10.4, 6.5,  1.5e6,  0.001],
    ['FFC',   'Fauji Fertilizer Co.',          'Fertilizer',  392.40,  8.1, 9.4,  3.0e6,  0.003],
    ['EFERT', 'Engro Fertilizers Ltd.',        'Fertilizer',  212.65,  7.3, 12.1, 2.6e6,  0.000],
    ['HUBC',  'The Hub Power Co.',             'Power',       148.90,  4.3, 13.8, 7.3e6, -0.001],
    ['KEL',   'K-Electric Ltd.',               'Power',         6.12, 25.0, 0.0,  95.0e6, 0.005],
    ['SYS',   'Systems Ltd.',                  'Technology',  168.35, 17.6, 1.9,  4.2e6, -0.003],
    ['TRG',   'TRG Pakistan Ltd.',             'Technology',   71.80, 30.5, 0.0,  11.6e6, -0.004],
    ['PSO',   'Pakistan State Oil Co.',        'OMC',         421.55,  5.6, 3.6,  5.1e6,  0.003],
    ['ATRL',  'Attock Refinery Ltd.',          'Refinery',    744.10,  6.1, 4.0,  1.0e6,  0.001],
    ['ILP',   'Interloop Ltd.',                'Textile',      78.20,  9.3, 5.2,  2.8e6, -0.002],
    ['NML',   'Nishat Mills Ltd.',             'Textile',     133.40,  5.2, 4.5,  1.9e6,  0.002],
    ['SEARL', 'The Searle Co.',                'Pharma',      104.65, 21.4, 0.0,  9.8e6,  0.005],
    ['AGP',   'AGP Ltd.',                      'Pharma',      198.30, 12.7, 2.2,  0.5e6,  0.001],
    ['INDU',  'Indus Motor Co.',               'Automobile', 2045.00,  9.6, 6.8,  0.2e6,  0.002]
  ];

  // Small deterministic random number generator (mulberry32)
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const r2 = (v) => Math.round(v * 100) / 100;

  function buildStocks() {
    const random = rng(441); // seed = course code CSC-441
    return BASE.map(([symbol, name, sector, lastClose, pe, dy, avgVol, drift]) => {
      // random walk of closing prices, then scaled so the last close = lastClose
      const raw = [1];
      for (let d = 1; d < DAYS; d++) {
        const shock = (random() - 0.5) * 0.04;
        raw.push(raw[d - 1] * (1 + drift + shock));
      }
      const scale = lastClose / raw[DAYS - 1];
      const close = raw.map((v) => r2(v * scale));
      const open = [];
      const high = [];
      const low = [];
      const volume = [];
      for (let d = 0; d < DAYS; d++) {
        const o = d === 0 ? close[0] * (1 - drift) : close[d - 1] * (1 + (random() - 0.5) * 0.01);
        open.push(r2(o));
        high.push(r2(Math.max(o, close[d]) * (1 + random() * 0.012)));
        low.push(r2(Math.min(o, close[d]) * (1 - random() * 0.012)));
        volume.push(Math.round(avgVol * (0.5 + random())));
      }
      const last = DAYS - 1;
      const shares = (avgVol * 400 + 2e8 * random()) ; // made-up share count
      return {
        symbol,
        name,
        sector,
        open: open[last],
        high: high[last],
        low: low[last],
        close: close[last],
        volume: volume[last],
        pe,
        eps: r2(close[last] / pe),
        dividend_yield: dy,
        market_cap: r2((close[last] * shares) / 1e9),
        history: { open, high, low, close, volume }
      };
    });
  }

  P.DATA = { stocks: buildStocks() };
})(typeof window !== 'undefined' ? window : globalThis);
