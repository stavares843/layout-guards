// @ts-check
// The published entry points resolve through the exports map, from CommonJS
// and from ESM, by package name.
const { test, expect } = require('@playwright/test');

test('CommonJS subpaths', () => {
  const root = require('layout-guards');
  const pw = require('layout-guards/playwright');
  const cy = require('layout-guards/cypress');
  expect(typeof root.runLayoutGuards).toBe('function');
  expect(typeof root.formatReport).toBe('function');
  expect(typeof pw.expectLayoutGuards).toBe('function');
  expect(typeof pw.checkLayout).toBe('function');
  expect(typeof pw.layoutMatrix).toBe('function');
  expect(pw.DEFAULT_VIEWPORTS).toEqual([320, 375, 414, 768]);
  expect(typeof cy.registerCheckLayout).toBe('function');
  expect(require('layout-guards/package.json').name).toBe('layout-guards');
});

test('ESM named imports', async () => {
  const { execFileSync } = require('node:child_process');
  const src = `
    import { runLayoutGuards, CHECKS } from 'layout-guards';
    import { expectLayoutGuards, layoutMatrix } from 'layout-guards/playwright';
    import { registerCheckLayout } from 'layout-guards/cypress';
    console.log([typeof runLayoutGuards, CHECKS.length, typeof expectLayoutGuards, typeof layoutMatrix, typeof registerCheckLayout].join(','));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', src], { cwd: __dirname, encoding: 'utf8' });
  expect(out.trim()).toBe('function,5,function,function,function');
});

test('the core is self-contained, so it can be serialised into a page', () => {
  const { runLayoutGuards } = require('layout-guards');
  // Rebuilding it from its source alone works only if it closes over nothing.
  const rebuilt = new Function('return (' + runLayoutGuards.toString() + ')')();
  expect(typeof rebuilt).toBe('function');
  expect(runLayoutGuards.toString()).not.toMatch(/\brequire\(/);
});

test('every entry exports at runtime what its types declare', async () => {
  const pw = require('layout-guards/playwright');
  for (const name of ['CHECKS', 'offendersOf', 'countOffenders', 'formatReport', 'runLayoutGuards']) {
    expect(pw[name], name).toBeDefined();
  }
  expect(pw.CHECKS).toEqual(require('layout-guards').CHECKS);
  const { execFileSync } = require('node:child_process');
  const src = `
    import lg, { CHECKS } from 'layout-guards';
    import pw, { offendersOf, countOffenders, CHECKS as P } from 'layout-guards/playwright';
    import cy from 'layout-guards/cypress';
    console.log([typeof lg.runLayoutGuards, typeof pw.checkLayout, typeof cy.registerCheckLayout, typeof offendersOf, countOffenders({}), P === CHECKS].join(','));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', src], { cwd: __dirname, encoding: 'utf8' });
  expect(out.trim()).toBe('function,function,function,function,0,true');
});
