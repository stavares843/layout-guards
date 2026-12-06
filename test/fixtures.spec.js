// @ts-check
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { CASES, PASSING, VIEWPORTS } = require('./cases');

function matches(actual, expected) {
  return expected instanceof RegExp ? expected.test(actual) : actual === expected;
}

for (const viewport of VIEWPORTS) {
  test.describe(`fixtures @ ${viewport.width}px`, () => {
    test.use({ viewport });

    for (const c of CASES) {
      test(`${c.name}: broken page fails ${Object.keys(c.fails).join(', ')}`, async ({ page }) => {
        await page.goto(`/${c.name}-broken`);
        const res = await checkLayout(page);
        const failing = Object.keys(res.results).filter((k) => res.results[k].length);
        expect(failing.sort(), res.report).toEqual(Object.keys(c.fails).sort());
        for (const [check, wanted] of Object.entries(c.fails)) {
          const got = res.results[check];
          expect(got, res.report).toHaveLength(wanted.length);
          for (const w of wanted) {
            const o = got.find((g) => matches(g.label, w.label) && (!w.message || matches(g.message, w.message)));
            expect(o, `no ${check} offender labelled ${w.label}\n${res.report}`).toBeTruthy();
            if (!o) continue;
            expect(o.check).toBe(check);
            expect(o.selector.length).toBeGreaterThan(0);
            expect(o.box.width).toBeGreaterThan(0);
            expect(o.px).toBeGreaterThan(0);
            if ('culprit' in w) expect(o.culprit && o.culprit.label).toBe(w.culprit);
            if (w.side) expect(o.side).toBe(w.side);
            if (w.px) expect(o.px).toBe(w.px);
            // The selector path finds the element it describes.
            await expect(page.locator(o.selector)).toHaveCount(1);
          }
        }
        await expect(expectLayoutGuards(page)).rejects.toThrow(Object.keys(c.fails)[0]);
      });

      test(`${c.name}: fixed twin passes`, async ({ page }) => {
        await page.goto(`/${c.name}-fixed`);
        const res = await expectLayoutGuards(page);
        expect(res.ok).toBe(true);
        expect(Object.keys(res.results).sort()).toEqual(
          ['clippedContent', 'fixedOverlap', 'scrollLock', 'tapTargets', 'unreachableOverflow']
        );
      });
    }

    for (const name of PASSING) {
      test(`${name}: passes`, async ({ page }) => {
        await page.goto(`/${name}`);
        await expectLayoutGuards(page);
      });
    }
  });
}
