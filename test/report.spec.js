// @ts-check
const { test, expect } = require('@playwright/test');
const { formatReport, countOffenders, offendersOf, CHECKS } = require('../dist');

const results = {
  clippedContent: [
    {
      check: 'clippedContent',
      selector: 'main > div.card > table.billing-history',
      label: 'table.billing-history',
      box: { x: 32, y: 120, width: 520, height: 140 },
      culprit: { selector: 'main > div.card', label: 'div.card', reason: 'overflow:hidden' },
      px: 212,
      side: 'right',
      message: 'cut 212px on the right by div.card (overflow:hidden), no scroll path',
    },
  ],
  fixedOverlap: [
    {
      check: 'fixedOverlap',
      selector: 'main > button',
      label: 'button "Save"',
      box: { x: 16, y: 900, width: 80, height: 44 },
      culprit: { selector: 'nav.bottom-bar', label: 'nav.bottom-bar', reason: 'position:fixed' },
      px: 38,
      side: null,
      message: 'covered 38px by nav.bottom-bar',
    },
  ],
  tapTargets: [],
};

test('formatReport prints one aligned line per offender', () => {
  expect(formatReport(results, { path: '/settings', width: 375 })).toBe(
    [
      '/settings @ 375px',
      '  ✗ clippedContent  table.billing-history  cut 212px on the right by div.card (overflow:hidden), no scroll path',
      '  ✗ fixedOverlap    button "Save"  covered 38px by nav.bottom-bar',
    ].join('\n')
  );
});

test('formatReport says so when there is nothing to report', () => {
  expect(formatReport({ tapTargets: [] }, { path: '/', width: 320 })).toBe('/ @ 320px\n  no layout offenders');
});

test('verbose adds the selector path', () => {
  expect(formatReport(results, { path: '/settings', verbose: true })).toContain('\n      at main > div.card > table.billing-history\n');
});

test('countOffenders and offendersOf follow check order', () => {
  expect(countOffenders(results)).toBe(2);
  expect(offendersOf(results).map((o) => o.check)).toEqual(['clippedContent', 'fixedOverlap']);
  expect(CHECKS).toEqual(['unreachableOverflow', 'clippedContent', 'scrollLock', 'fixedOverlap', 'tapTargets']);
});
