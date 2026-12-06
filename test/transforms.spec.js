// @ts-check
// Clip rects under scaled ancestors: client sizes are layout sizes, rects are
// scaled, and the two have to be put on the same footing.
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });

const card = (scale, inner) => `${HEAD}
  <div style="transform:scale(${scale});transform-origin:0 0;width:300px">
    <div class="card" style="overflow:hidden;width:150px;border:1px solid #000">${inner}</div></div>`;

test('scale(0.5): a table cut by the card is reported, with the cut in screen px', async ({ page }) => {
  await page.setContent(card(0.5, '<table class="t" style="width:250px;background:#eee"><tr><td>wide</td></tr></table>'));
  const res = await checkLayout(page);
  expect(failing(res)).toEqual(['clippedContent']);
  const o = res.results.clippedContent[0];
  expect(o.label).toBe('table.t');
  expect(o.side).toBe('right');
  // 250 - 148 layout px cut, at half scale.
  expect(o.px).toBe(51);
});

test('scale(0.5): content that fits the card passes', async ({ page }) => {
  await page.setContent(card(0.5, '<p style="margin:0;width:140px;background:#eee">fits</p>'));
  await expectLayoutGuards(page);
});

test('scale(2): content that fits the card passes', async ({ page }) => {
  await page.setContent(card(2, '<p style="margin:0;width:140px;background:#eee">fits</p>'));
  await expectLayoutGuards(page, { checks: ['clippedContent'] });
});

test('scale(2): content cut by the card is reported in screen px', async ({ page }) => {
  await page.setContent(card(2, '<p class="w" style="margin:0;width:160px;background:#eee">too wide</p>'));
  const res = await checkLayout(page, { checks: ['clippedContent'] });
  expect(labels(res.results.clippedContent)).toEqual(['p.w']);
  expect(res.results.clippedContent[0].px).toBe(24);
});

test('scale(0.5): the scroll offset of a scaled scroll container is scaled too', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="transform:scale(0.5);transform-origin:0 0;width:300px">
    <div class="rail" style="overflow-x:auto;width:300px"><div style="display:flex;width:900px">
      <div class="first" style="flex:0 0 300px;margin-left:-20px;height:80px;background:#dfe9f5">first</div>
      <div style="flex:0 0 300px;height:80px;background:#e5dff5">second</div></div></div></div>`);
  await page.evaluate(() => (document.querySelector('.rail').scrollLeft = 100));
  const res = await checkLayout(page, { checks: ['unreachableOverflow'] });
  expect(labels(res.results.unreachableOverflow)).toEqual(['div.first']);
  expect(res.results.unreachableOverflow[0].px).toBe(10);
});
