// @ts-check
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../lib/playwright');
const { HEAD, TALL, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });

test.describe('scroll positions', () => {
  const page2 = `${HEAD}<header style="position:sticky;top:0;height:40px;background:#ccc">Header</header>
    <div class="slider" style="overflow:hidden;width:375px"><div style="display:flex;width:1125px">
      <div style="flex:0 0 375px;height:60px"><a href="#1">one</a></div>
      <div style="flex:0 0 375px;height:60px"><a href="#2">two</a></div>
      <div style="flex:0 0 375px;height:60px"><a href="#3">three</a></div></div></div>
    <div class="list" style="height:200px;overflow:auto">${Array.from({ length: 30 }, (_, i) => `<p><a href="#i${i}">item ${i}</a></p>`).join('')}</div>
    ${TALL}`;

  test('checkLayout twice gives the same result and leaves inner containers where they were', async ({ page }) => {
    await page.setContent(page2);
    await page.evaluate(() => (document.querySelector('.list').scrollTop = 50));
    const first = await checkLayout(page);
    // The hidden slides are in the result, so a scrolled slider would change it.
    expect(failing(first)).toContain('clippedContent');
    const after = () =>
      page.evaluate(() => [document.querySelector('.slider').scrollLeft, document.querySelector('.list').scrollTop, scrollX, scrollY]);
    expect(await after()).toEqual([0, 50, 0, 0]);
    const second = await checkLayout(page);
    expect(second.results).toEqual(first.results);
    expect(await after()).toEqual([0, 50, 0, 0]);
  });

  test('every check starts from the top of the page, whatever the scroll position', async ({ page }) => {
    await page.setContent(`${HEAD}${TALL}<div class="clip" style="overflow:hidden;height:40px"><p class="cut" style="margin:0;height:80px;background:#eee">Cut</p></div>${TALL}`);
    const atTop = await checkLayout(page);
    expect(labels(atTop.results.clippedContent)).toEqual(['p.cut']);
    await page.evaluate(() => window.scrollTo(0, 1500));
    const scrolled = await checkLayout(page);
    // Boxes are in document coordinates, so they do not move with the scroll.
    expect(scrolled.results).toEqual(atTop.results);
    expect(scrolled.results.clippedContent[0].box.y).toBe(2000);
    expect(await page.evaluate(() => scrollY)).toBe(1500);
  });
});
