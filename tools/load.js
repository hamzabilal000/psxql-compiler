// Loads all compiler modules in Node.js (the browser loads them with <script> tags).
const path = require('path');
const ORDER = ['errors', 'language', 'lexer', 'parser', 'symbol-table', 'semantic',
  'optimizer', 'icg', 'vm', 'data', 'compiler'];
ORDER.forEach((f) => require(path.join(__dirname, '..', 'src', f + '.js')));
module.exports = globalThis.PSXQL;
