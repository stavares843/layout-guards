import { test, expect } from '@playwright/test';
import { checkLayout, expectLayoutGuards } from '../dist/playwright';
import { HEAD, TALL, failing, labels } from './helpers';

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

test.describe('probing', () => {
  test('a bar over the lower part of a tall button is found off centre, with the covered share', async ({ page }) => {
    await page.setContent(`${HEAD}<main>${TALL}<button class="save" style="display:block;width:200px;height:80px;margin:0">Save</button>
      <div style="height:34px"></div></main>
      <nav class="bar" style="position:fixed;bottom:0;left:0;right:0;height:64px;background:#222"></nav>`);
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    expect(res.results.fixedOverlap).toHaveLength(1);
    const o = res.results.fixedOverlap[0];
    expect(o).toMatchObject({ label: 'button "Save"', px: 30, covered: 0.33, culprit: { label: 'nav.bar', reason: 'position:fixed' } });
    expect(o.message).toBe('covered 30px by nav.bar (position:fixed) even when scrolled into view (3 of 9 points)');
  });

  test('a control too tall to clear a sticky header and a bottom bar at once is not reported when both ends scroll clear', async ({ page }) => {
    await page.setContent(`${HEAD}<header style="position:sticky;top:0;height:57px;background:#ccc">Header</header>
      <main><div role="tabpanel" tabindex="0" class="panel" style="height:950px">Panel</div><div style="height:80px"></div></main>
      <nav class="bar" style="position:fixed;bottom:0;left:0;right:0;height:64px;background:#222"></nav>`);
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    expect(res.results.fixedOverlap).toEqual([]);
  });

  test('a control taller than the screen is reported when its end stays under the bar', async ({ page }) => {
    await page.setContent(`${HEAD}<main><div role="tabpanel" tabindex="0" class="panel" style="height:1200px">Panel</div></main>
      <nav class="bar" style="position:fixed;bottom:0;left:0;right:0;height:64px;background:#222"></nav>`);
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    expect(res.results.fixedOverlap).toHaveLength(1);
    const o = res.results.fixedOverlap[0];
    expect(o).toMatchObject({ label: 'div "Panel"', px: 64, side: 'bottom', culprit: { label: 'nav.bar', reason: 'position:fixed' } });
    expect(o.message).toBe('its bottom is covered 64px by nav.bar (position:fixed) at every scroll position');
  });

  test('a fully covered control reports a covered share of 1', async ({ page }) => {
    await page.goto('/bottom-bar-broken');
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    expect(res.results.fixedOverlap[0]).toMatchObject({ label: 'button "Save"', covered: 1 });
  });

  test('the box is in document coordinates, not where the probe scrolled it', async ({ page }) => {
    await page.setContent(`${HEAD}<main style="padding:16px">${TALL}<button class="pay" style="width:100px;height:44px">Pay</button></main>
      <div class="cookie" style="position:fixed;left:0;right:0;bottom:0;height:120px;background:#fff"></div>`);
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    const docBox = await page.locator('.pay').evaluate((b) => {
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) };
    });
    expect(res.results.fixedOverlap[0].box).toEqual(docBox);
    expect(docBox.y).toBe(2016);
  });

  test('a fixed box inside the control\'s own fixed bar does not count as covering it', async ({ page }) => {
    await page.setContent(`${HEAD}<main style="padding:16px">${TALL}</main>
      <nav class="bar" style="position:fixed;left:0;right:0;bottom:0;height:64px;background:#eee;padding:10px">
        <button style="width:120px;height:44px">Save</button>
        <div class="badge" style="position:fixed;left:0;bottom:0;width:150px;height:30px;background:#fd0">3 changes</div></nav>`);
    await expectLayoutGuards(page, { checks: ['fixedOverlap'] });
    // The same badge outside the bar covers the button.
    await page.evaluate(() => document.body.appendChild(document.querySelector('.badge')));
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    expect(res.results.fixedOverlap.map((o) => [o.label, o.culprit.label])).toEqual([['button "Save"', 'div.badge']]);
  });

  test('a sticky header over its own nested sticky toolbar is not a cover', async ({ page }) => {
    await page.setContent(`${HEAD}<header style="position:sticky;top:0;height:100px;background:#ddd">
      <a href="#home" style="display:inline-block;width:100px;height:44px">Home</a>
      <div style="position:sticky;top:0;margin-top:-44px;height:20px;width:150px;background:#fd0">notice</div></header>
      <main style="padding:16px">${TALL}</main>`);
    await expectLayoutGuards(page, { checks: ['fixedOverlap'] });
  });

  test('while a modal is open, only the controls inside it are probed', async ({ page }) => {
    await page.setContent(`${HEAD}<main style="padding:16px"><button style="width:100px;height:44px">Behind</button>${TALL}</main>
      <div class="backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,.5)">
        <div role="dialog" aria-modal="true" style="margin:100px auto;width:250px;background:#fff;padding:16px">
          <button style="width:100px;height:44px">OK</button></div></div>`);
    await expectLayoutGuards(page, { checks: ['fixedOverlap'] });
    await page.evaluate(() => document.querySelector('[role=dialog]').removeAttribute('aria-modal'));
    const res = await checkLayout(page, { checks: ['fixedOverlap'] });
    expect(labels(res.results.fixedOverlap)).toEqual(['button "Behind"']);
  });

  test('a disabled control is not probed', async ({ page }) => {
    await page.setContent(`${HEAD}<main style="padding:16px">${TALL}<button class="b" disabled style="width:100px;height:44px">Pay</button></main>
      <div style="position:fixed;left:0;right:0;bottom:0;height:120px;background:#fff"></div>`);
    await expectLayoutGuards(page, { checks: ['fixedOverlap'] });
    await page.evaluate(() => document.querySelector('.b').removeAttribute('disabled'));
    expect((await checkLayout(page, { checks: ['fixedOverlap'] })).count).toBe(1);
  });
});
