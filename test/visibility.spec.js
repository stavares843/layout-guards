// @ts-check
// What counts as hidden on purpose. Each case is reported once the hiding is
// taken away, so a test fails if the rule that excuses it stops working.
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });

// A box pushed 50px past the left edge, and two tiny neighbouring links.
const content = (k) =>
  `<p class="${k}" style="margin:0 0 0 -50px;background:#eee">${k} text</p>` +
  `<div style="display:flex"><a href="#1">1</a><a href="#2">2</a></div>`;

test('collapsed content is not measured: content-visibility, until-found, closed details', async ({ page }) => {
  await page.setContent(`${HEAD}<main style="padding:16px">
    <div id="cv" style="content-visibility:hidden">${content('cv')}</div>
    <div id="uf" hidden="until-found">${content('uf')}</div>
    <details id="det"><summary style="display:block;min-height:44px">More</summary>${content('det')}</details>
  </main>`);
  await expectLayoutGuards(page);

  await page.evaluate(() => {
    document.getElementById('cv').style.contentVisibility = 'visible';
    document.getElementById('uf').removeAttribute('hidden');
    /** @type {HTMLDetailsElement} */ (document.getElementById('det')).open = true;
  });
  const res = await checkLayout(page);
  expect(labels(res.results.unreachableOverflow)).toEqual(['p.cv', 'p.uf', 'p.det']);
  expect(res.results.tapTargets).toHaveLength(6);
});

test('without checkVisibility the manual rules still hide collapsed and invisible content', async ({ page }) => {
  await page.setContent(`${HEAD}<main style="padding:16px">
    <div style="content-visibility:hidden">${content('cv')}</div>
    <div hidden="until-found">${content('uf')}</div>
    <details><summary style="display:block;min-height:44px">More</summary>${content('det')}</details>
    <div style="visibility:hidden">${content('vis')}</div>
    <div style="opacity:0">${content('op')}</div>
  </main>`);
  await page.evaluate(() => {
    // @ts-ignore: an engine without the API
    delete Element.prototype.checkVisibility;
  });
  expect(await page.evaluate(() => typeof document.body.checkVisibility)).toBe('undefined');
  await expectLayoutGuards(page);
});

test('the summary of a closed details is still measured', async ({ page }) => {
  await page.setContent(`${HEAD}<main style="padding:16px">
    <details><summary class="s" style="margin-left:-40px">Shipping</summary><p>Body</p></details></main>`);
  const res = await checkLayout(page, { checks: ['unreachableOverflow'] });
  expect(labels(res.results.unreachableOverflow)).toEqual(['summary "Shipping"']);
});

for (const [name, attr] of [
  ['aria-hidden', 'aria-hidden="true"'],
  ['inert', 'inert'],
  ['opacity:0', 'style="opacity:0"'],
  ['visibility:hidden', 'style="visibility:hidden"'],
]) {
  test(`${name} hides a subtree from every check`, async ({ page }) => {
    await page.setContent(`${HEAD}<main style="padding:16px"><div class="wrap" ${attr}>${content('x')}</div></main>`);
    await expectLayoutGuards(page);
    await page.evaluate(() => {
      const w = /** @type {HTMLElement} */ (document.querySelector('.wrap'));
      for (const a of ['aria-hidden', 'inert', 'style']) w.removeAttribute(a);
    });
    const res = await checkLayout(page);
    expect(failing(res).sort()).toEqual(['tapTargets', 'unreachableOverflow']);
  });
}
