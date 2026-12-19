// Syntax-check every JS file in src/ and scripts/ (CI + local).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}
let failed = false;
for (const file of [...walk('src'), ...walk('scripts')]) {
  try {
    new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
    console.log('ok', file);
  } catch (e) {
    failed = true;
    console.error('FAIL', file, e.message);
  }
}
process.exit(failed ? 1 : 0);
