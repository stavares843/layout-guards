// Type-checks an ESM and a CommonJS consumer of every entry point under
// module node16 and nodenext. Needs TypeScript: set LAYOUT_GUARDS_TSC to a
// tsc binary, or have the typescript package resolvable; skipped otherwise.
import { test, expect } from '@playwright/test';
import path = require('node:path');
import { execFileSync } from 'node:child_process';
import fs = require('node:fs');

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

// moduleResolution node10 ignores the exports map: subpath types come from typesVersions.
test('types resolve for a CommonJS consumer under moduleResolution node10', () => {
  const tsc = findTsc();
  test.skip(!tsc, 'TypeScript is not installed (set LAYOUT_GUARDS_TSC)');
  if (!tsc) return;
  // Inside the repo, so cypress and @playwright/test resolve from its node_modules.
  const dir = path.join(__dirname, '..', 'test-results', 'types-node10');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.join(__dirname, '..'), path.join(dir, 'node_modules', 'layout-guards'), 'dir');
  fs.copyFileSync(path.join(__dirname, 'types', 'cjs.cts'), path.join(dir, 'consumer.ts'));
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'commonjs',
        moduleResolution: 'node10',
        ignoreDeprecations: '6.0',
        target: 'es2022',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        esModuleInterop: true,
        types: ['cypress'],
      },
      files: ['consumer.ts'],
    })
  );
  let out = '';
  try {
    execFileSync(tsc.cmd, [...tsc.pre, '-p', dir], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
  }
  expect(out).toBe('');
});
