// @ts-check
// Clips other than overflow: containment, overflow-clip-margin, clip-path.
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });
const CC = { checks: /** @type {const} */ (['clippedContent']) };

test('contain:paint clips like overflow, and the reason says so', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="card" style="contain:paint;width:200px;border:1px solid">
    <table class="t" style="white-space:nowrap;background:#eee"><tr><td>aaaaaaaaaaaaaaaaaaaaaaaaaaaaa</td></tr></table></div>`);
  const res = await checkLayout(page);
  expect(failing(res)).toEqual(['clippedContent']);
  expect(res.results.clippedContent[0]).toMatchObject({ label: 'table.t', side: 'right', culprit: { label: 'div.card', reason: 'contain:paint' } });
  expect(res.results.clippedContent[0].message).toMatch(/^cut \d+px on the right by div\.card \(contain:paint\)/);
});

test('contain:strict and contain:content name themselves', async ({ page }) => {
  for (const v of ['strict', 'content']) {
    await page.setContent(`${HEAD}<div class="card" style="contain:${v};width:200px;height:60px">
      <p class="p" style="margin:0;width:300px;background:#eee">wide</p></div>`);
    const res = await checkLayout(page, CC);
    expect(res.results.clippedContent[0].culprit.reason).toBe('contain:' + v);
  }
});

test('a fixed box inside contain:paint is contained, and clipped, by it', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="host" style="contain:paint;height:50px;border:1px solid">
    <div class="fx" style="position:fixed;top:30px;left:0;width:200px;height:60px;background:#f99">fixed</div></div>`);
  const res = await checkLayout(page, CC);
  expect(labels(res.results.clippedContent)).toEqual(['div.fx']);
  expect(res.results.clippedContent[0].side).toBe('bottom');
});

test('an absolute box escapes overflow:hidden but not a transformed one', async ({ page }) => {
  const make = (t) => `${HEAD}<div style="padding:16px"><div class="clip" style="overflow:hidden;height:44px;${t}">
    <ul class="menu" style="position:absolute;top:30px;left:16px;margin:0;padding:8px;background:#fff;border:1px solid #ccc">
    <li>Rename</li><li>Duplicate</li></ul></div></div>`;
  await page.setContent(make(''));
  await expectLayoutGuards(page, CC);
  await page.setContent(make('transform:translateZ(0)'));
  expect(labels((await checkLayout(page, CC)).results.clippedContent)).toEqual(['ul.menu']);
  await page.setContent(make('will-change:transform'));
  expect(labels((await checkLayout(page, CC)).results.clippedContent)).toEqual(['ul.menu']);
  await page.setContent(make('filter:blur(0)'));
  expect(labels((await checkLayout(page, CC)).results.clippedContent)).toEqual(['ul.menu']);
});

test('a menu partly over a clip that does not contain it is not cut by that clip', async ({ page }) => {
  // The inner overflow:hidden box is not the menu's containing block; the menu
  // overlaps its edge and must be judged against the positioned host only.
  await page.setContent(`${HEAD}<div class="host" style="position:relative;padding:16px">
    <div class="inner" style="overflow:hidden;height:44px;width:150px">
      <ul class="menu" style="position:absolute;top:30px;left:100px;margin:0;padding:8px;background:#fff;border:1px solid #ccc">
      <li>Rename</li><li>Duplicate</li></ul></div></div>`);
  await expectLayoutGuards(page, CC);
});

test('overflow:clip honours overflow-clip-margin', async ({ page }) => {
  const supported = await page.evaluate(() => CSS.supports('overflow-clip-margin', '20px'));
  await page.setContent(`${HEAD}<div style="overflow:clip;overflow-clip-margin:20px;width:200px;margin:30px;height:40px">
    <div class="b" style="width:210px;height:40px;background:#ccc">x</div></div>`);
  const res = await checkLayout(page, CC);
  // Without support the engine clips at the padding box, and that is a real cut.
  expect(labels(res.results.clippedContent)).toEqual(supported ? [] : ['div.b']);
  await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.b')).style.width = '230px'));
  const res2 = await checkLayout(page, CC);
  expect(res2.results.clippedContent[0]).toMatchObject({ label: 'div.b', px: supported ? 10 : 30, culprit: { reason: 'overflow:clip' } });
});

test('overflow-clip-margin does not widen overflow:hidden', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="overflow:hidden;overflow-clip-margin:20px;width:200px;margin:30px;height:40px">
    <div class="b" style="width:210px;height:40px;background:#ccc">x</div></div>`);
  expect(labels((await checkLayout(page, CC)).results.clippedContent)).toEqual(['div.b']);
});

test('clip-path: inset() on an ancestor cuts content like a clip rect', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="card" style="clip-path:inset(0 50% 0 0);width:300px">
    <p class="t" style="background:#eee;margin:0">Price: 49 per month, billed annually</p></div>`);
  const res = await checkLayout(page);
  expect(failing(res)).toEqual(['clippedContent']);
  expect(res.results.clippedContent[0]).toMatchObject({ label: 'p.t', side: 'right', px: 150 });
  expect(res.results.clippedContent[0].culprit.reason).toMatch(/^clip-path:inset\(0px 50% 0px 0px\)/);
});

test('clip-path: inset() that clips nothing, or only rounds corners, passes', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="clip-path:inset(0 round 8px);width:300px"><p style="background:#eee;margin:0">Fits</p></div>
    <div style="clip-path:inset(0px);width:300px"><p style="background:#eee;margin:0">Fits</p></div>`);
  await expectLayoutGuards(page);
});

test('clip-path: inset() on an element cuts its own text', async ({ page }) => {
  await page.setContent(`${HEAD}<p class="t" style="clip-path:inset(0 0 50% 0);margin:0;line-height:20px">Line one<br>Line two</p>`);
  const res = await checkLayout(page, CC);
  expect(res.results.clippedContent[0]).toMatchObject({ label: 'p.t "Line one Line two"', side: 'bottom' });
});

test('clip-path cuts an absolute descendant that its box does not contain', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="position:relative;padding:16px">
    <div class="clip" style="clip-path:inset(0 50% 0 0);width:300px;height:60px">
      <div class="abs" style="position:absolute;top:16px;left:16px;width:280px;height:40px;background:#eee">Total</div></div></div>`);
  const res = await checkLayout(page, CC);
  expect(res.results.clippedContent[0]).toMatchObject({ label: 'div.abs', side: 'right', culprit: { label: 'div.clip' } });
});
