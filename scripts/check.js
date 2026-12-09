const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ejs = require('ejs');
let count = 0;
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.cache', 'test-results', 'playwright-report', 'uploads'].includes(item.name)) continue;
    const file = path.join(dir, item.name);
    if (item.isDirectory()) walk(file);
    else if (file.endsWith('.js')) { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); count++; }
    else if (file.endsWith('.ejs')) { ejs.compile(fs.readFileSync(file, 'utf8'), { filename: file }); count++; }
  }
}
walk(path.join(__dirname, '..'));
console.log(`Syntax checks passed for ${count} JavaScript and EJS files.`);
