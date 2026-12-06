// @ts-check
const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../dist/playwright');
const { HEAD } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });

test('selector paths with Tailwind arbitrary-value classes resolve to exactly the element', async ({ page }) => {
  await page.setContent(`${HEAD}
    <div class="bg-[#fff] overflow-hidden" data-k="card" style="overflow:hidden;width:200px">
      <table class="t" data-k="table" style="white-space:nowrap;background:#eee"><tr><td>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</td></tr></table></div>
    <div class="flex w-[calc(100%-2rem)]">
      <a class="text-[#333] p-0.5" data-k="x" href="#" style="display:inline-block;width:20px;height:20px">x</a>
      <a class="text-[#333] p-0.5" data-k="y" href="#" style="display:inline-block;width:20px;height:20px">y</a>
    </div>`);
  const res = await checkLayout(page);
  const all = Object.values(res.results).flat();
  expect(all.map((o) => o.check).sort()).toEqual(['clippedContent', 'tapTargets', 'tapTargets']);
  const keyOf = (sel) => page.locator(sel).evaluate((n) => n.getAttribute('data-k'));
  for (const o of all) {
    await expect(page.locator(o.selector), o.selector).toHaveCount(1);
    if (o.culprit) await expect(page.locator(o.culprit.selector), o.culprit.selector).toHaveCount(1);
  }
  const clipped = res.results.clippedContent[0];
  expect(await keyOf(clipped.selector)).toBe('table');
  expect(clipped.selector).toContain('bg-\\[\\#fff\\]');
  expect(await keyOf(clipped.culprit.selector)).toBe('card');
  expect(await Promise.all(res.results.tapTargets.map((o) => keyOf(o.selector)))).toEqual(['x', 'y']);
});

test('a non-unique id falls back to tag, classes and position', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="card" style="overflow:hidden;width:200px">
    <p id="dup" style="margin:0">first</p>
    <p id="dup" class="ref" style="margin:0;white-space:nowrap">Reference ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789</p></div>`);
  const res = await checkLayout(page, { checks: ['clippedContent'] });
  expect(res.results.clippedContent).toHaveLength(1);
  const sel = res.results.clippedContent[0].selector;
  expect(sel).not.toContain('#dup');
  await expect(page.locator(sel)).toHaveCount(1);
  await expect(page.locator(sel)).toHaveClass('ref');
});
