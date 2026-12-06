// @ts-check
// Small rules that a fixture exercising several at once cannot pin down.
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });

test.describe('visually-hidden patterns, one at a time', () => {
  test('clip: rect() on a positioned element hides it, whatever its size', async ({ page }) => {
    const span = (clip) => `<span class="h" style="position:absolute;top:0;left:-60px;width:120px;${clip}">Search terms</span>`;
    await page.setContent(`${HEAD}<label style="position:relative;display:block">${span('clip:rect(0 0 0 0)')}</label>`);
    await expectLayoutGuards(page);
    await page.setContent(`${HEAD}<label style="position:relative;display:block">${span('')}</label>`);
    expect(labels((await checkLayout(page)).results.unreachableOverflow)).toEqual(['span.h']);
  });

  test('clip: rect() on a static element is ignored, as browsers ignore it', async ({ page }) => {
    await page.setContent(`${HEAD}<span class="h" style="display:block;margin-left:-60px;clip:rect(0 0 0 0)">Search terms</span>`);
    expect(labels((await checkLayout(page)).results.unreachableOverflow)).toEqual(['span.h']);
  });

  test('a 1x1 box with overflow hidden hides its text, without any clip', async ({ page }) => {
    // tolerance 0, so the box does not also count as a collapsed clip.
    const span = (size) => `<span class="h" style="position:absolute;${size};overflow:hidden;white-space:nowrap">Search terms</span>`;
    await page.setContent(`${HEAD}<div style="position:relative;padding:16px">${span('width:1px;height:1px')}</div>`);
    await expectLayoutGuards(page, { tolerance: 0 });
    await page.setContent(`${HEAD}<div style="position:relative;padding:16px">${span('width:2px;height:2px')}</div>`);
    expect(failing(await checkLayout(page, { tolerance: 0 }))).toEqual(['clippedContent']);
  });

  test('clip-path: inset(50%) and circle(0) hide an element', async ({ page }) => {
    for (const cp of ['inset(50%)', 'circle(0)']) {
      await page.setContent(`${HEAD}<span style="position:absolute;left:-60px;width:120px;clip-path:${cp}">Search terms</span>`);
      await expectLayoutGuards(page);
    }
  });
});

test('an opacity:0 descendant in the cut strip does not make the cut count', async ({ page }) => {
  const make = (o) => `${HEAD}<div class="card" style="overflow:hidden;width:200px"><div class="row" style="width:300px">
    <span>Visible</span><span style="display:inline-block;opacity:${o};width:60px;margin-left:150px;background:#000">x</span></div></div>`;
  await page.setContent(make(0));
  await expectLayoutGuards(page, { checks: ['clippedContent'] });
  await page.setContent(make(1));
  expect(labels((await checkLayout(page, { checks: ['clippedContent'] })).results.clippedContent)).toEqual(['div.row']);
});

test.describe('tolerance', () => {
  const hero = (px) => `${HEAD}<div class="hero" style="margin-left:-${px}px;background:#e8f0fe">Welcome</div>`;

  test('by default a 1px overflow is slack and 2px is reported', async ({ page }) => {
    await page.setContent(hero(1));
    await expectLayoutGuards(page);
    await page.setContent(hero(2));
    expect((await checkLayout(page)).results.unreachableOverflow[0]).toMatchObject({ label: 'div.hero', px: 2 });
  });

  test('tolerance: 0 reports the 1px overflow, and a larger tolerance hides more', async ({ page }) => {
    await page.setContent(hero(1));
    expect((await checkLayout(page, { tolerance: 0 })).results.unreachableOverflow[0]).toMatchObject({ px: 1 });
    await page.setContent(hero(4));
    await expectLayoutGuards(page, { tolerance: 5 });
  });
});

test('text-indent on the element between the text and the clip parks it', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="overflow:hidden;width:120px;height:44px;background:#123">
    <a class="logo" href="/" style="display:block;height:44px;white-space:nowrap;text-indent:100%">Brand</a></div>`);
  await expectLayoutGuards(page);
  await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.logo')).style.textIndent = '0'));
  await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.logo')).style.paddingLeft = '130px'));
  expect(failing(await checkLayout(page))).toEqual(['clippedContent']);
});

test('ellipsis text passes when an ancestor carries the full text in a title', async ({ page }) => {
  const make = (title) => `${HEAD}<a href="#r" ${title} style="display:block;min-height:44px">
    <p class="name" style="margin:0;width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Quarterly business review for the northern region</p></a>`;
  await page.setContent(make('title="Quarterly business review for the northern region"'));
  await expectLayoutGuards(page);
  await page.setContent(make(''));
  expect(labels((await checkLayout(page)).results.clippedContent)).toEqual([expect.stringMatching(/^p\.name/)]);
});

test('overflow on an inline element clips nothing', async ({ page }) => {
  // The inline-block starts 30px before the span's own box; an inline box's
  // overflow does not apply, so nothing is cut.
  await page.setContent(`${HEAD}<p style="margin:16px 0 0 60px"><span class="s" style="overflow:hidden">A<b style="display:inline-block;margin-left:-40px;width:60px;background:#ccc">b</b></span></p>`);
  await expectLayoutGuards(page, { checks: ['clippedContent'] });
  await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.s')).style.display = 'inline-block'));
  expect(failing(await checkLayout(page, { checks: ['clippedContent'] }))).toEqual(['clippedContent']);
});

test('the label of a control comes from aria-labelledby when there is no aria-label', async ({ page }) => {
  await page.setContent(`${HEAD}<span id="l1">Close</span><span id="l2">dialog</span>
    <div style="display:flex;padding:16px"><button aria-labelledby="l1 l2" style="width:24px;height:24px;padding:0">x</button><button style="width:24px;height:24px;padding:0">y</button></div>`);
  expect(labels((await checkLayout(page, { checks: ['tapTargets'] })).results.tapTargets)).toEqual(['button "Close dialog"', 'button "y"']);
});
