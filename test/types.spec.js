// @ts-check
// Type-checks an ESM and a CommonJS consumer of every entry point under
// module node16 and nodenext. Needs TypeScript: set LAYOUT_GUARDS_TSC to a
// tsc binary, or have the typescript package resolvable; skipped otherwise.
const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function findTsc() {
  if (process.env.LAYOUT_GUARDS_TSC) return { cmd: process.env.LAYOUT_GUARDS_TSC, pre: [] };
  try {
    return { cmd: process.execPath, pre: [require.resolve('typescript/bin/tsc')] };
  } catch {
    return null;
  }
}

for (const mode of ['node16', 'nodenext']) {
  test(`types resolve for ESM and CommonJS consumers under module ${mode}`, () => {
    const tsc = findTsc();
    test.skip(!tsc, 'TypeScript is not installed (set LAYOUT_GUARDS_TSC)');
    if (!tsc) return;
    const project = path.join(__dirname, 'types', `tsconfig.${mode}.json`);
    let out = '';
    try {
      execFileSync(tsc.cmd, [...tsc.pre, '-p', project], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      out = String(e.stdout || '') + String(e.stderr || '');
    }
    expect(out).toBe('');
  });
}
