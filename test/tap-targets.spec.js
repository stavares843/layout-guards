// @ts-check
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards, runLayoutGuards } = require('../dist/playwright');
const { HEAD, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });
const TT = { checks: /** @type {const} */ (['tapTargets']) };
const tapLabels = async (page, o) => labels((await checkLayout(page, Object.assign({}, TT, o))).results.tapTargets);

test('a checkbox or radio is measured with its wrapping label', async ({ page }) => {
  await page.setContent(`${HEAD}<form style="padding:16px">
    <label style="display:flex;align-items:center;min-height:44px"><input type="checkbox" value="email" style="margin:0;width:16px;height:16px"> Email me</label>
    <label style="display:flex;align-items:center;min-height:44px"><input type="radio" value="weekly" style="margin:0;width:16px;height:16px"> Weekly</label></form>`);
  // Without the spacing exception, so only the size decides.
  await expectLayoutGuards(page, { checks: ['tapTargets'], tapSpacing: false });
  await page.evaluate(() => document.querySelectorAll('label').forEach((l) => (l.style.minHeight = '0')));
  expect(await tapLabels(page)).toEqual(['input "email"', 'input "weekly"']);
});

test('a checkbox is measured with its label[for]', async ({ page }) => {
  const row = (id) => `<div style="display:flex;align-items:center"><input id="${id}" value="${id}" type="checkbox" style="margin:0;width:16px;height:16px">
    <label for="${id}" style="display:block;min-height:44px;width:200px">Option ${id}</label></div>`;
  await page.setContent(`${HEAD}<form style="padding:16px">${row('a')}${row('b')}</form>`);
  await expectLayoutGuards(page, { checks: ['tapTargets'], tapSpacing: false });
  await page.evaluate(() => document.querySelectorAll('label').forEach((l) => (l.style.minHeight = '0')));
  expect(await tapLabels(page)).toEqual(['input "a"', 'input "b"']);
});

test('disabled controls are not measured', async ({ page }) => {
  const row = (attr) => `<div style="display:flex;gap:4px;padding:16px"><button ${attr} style="width:24px;height:24px;padding:0">B</button><button ${attr} style="width:24px;height:24px;padding:0">I</button></div>`;
  await page.setContent(`${HEAD}${row('disabled')}${row('aria-disabled="true"')}`);
  await expectLayoutGuards(page, TT);
  await page.evaluate(() => document.querySelectorAll('button').forEach((b) => { b.disabled = false; b.removeAttribute('aria-disabled'); }));
  expect(await tapLabels(page)).toHaveLength(4);
});

test('small targets inside a larger target are exempt', async ({ page }) => {
  await page.setContent(`${HEAD}<a class="card" href="#card" style="display:block;margin:16px;height:80px;background:#eee">
    <span role="button" tabindex="0" style="display:inline-block;width:20px;height:20px">A</span>
    <span role="button" tabindex="0" style="display:inline-block;width:20px;height:20px">B</span></a>`);
  await expectLayoutGuards(page, TT);
  // The same pair outside the card crowd each other.
  await page.evaluate(() => document.querySelector('.card').replaceWith(...Array.from(document.querySelector('.card').children)));
  expect(await tapLabels(page)).toEqual(['span "A"', 'span "B"']);
});

test('a small target is crowded by a big neighbour only within the circle', async ({ page }) => {
  const make = (gap) => `${HEAD}<div style="display:flex;align-items:flex-start;padding:16px">
    <button class="s" aria-label="Close" style="width:24px;height:24px;padding:0;margin-right:${gap}px">x</button>
    <button style="width:120px;height:44px">Save changes</button></div>`;
  await page.setContent(make(4));
  expect(await tapLabels(page)).toEqual(['button "Close"']);
  // Centre 12px from its right edge: the 44px circle (less the 1px tolerance)
  // reaches 9px past it, and no further.
  await page.setContent(make(8));
  expect(await tapLabels(page)).toEqual(['button "Close"']);
  await page.setContent(make(12));
  await expectLayoutGuards(page, TT);
});

test('two small targets are crowded when their centres are closer than the minimum', async ({ page }) => {
  const make = (gap) => `${HEAD}<div style="display:flex;padding:16px"><a href="#1" style="display:block;width:20px;height:20px;margin-right:${gap}px">1</a><a href="#2" style="display:block;width:20px;height:20px">2</a></div>`;
  await page.setContent(make(22));
  expect(await tapLabels(page)).toEqual(['a "1"', 'a "2"']);
  await page.setContent(make(25));
  await expectLayoutGuards(page, TT);
});

test('neighbours on either side of a bucket edge still crowd each other', async ({ page }) => {
  // Centres at x=40 and x=48, around the 44px bucket edge; and at y=40 and y=48.
  await page.setContent(`${HEAD}
    <a href="#a" style="position:absolute;left:30px;top:200px;width:20px;height:20px">a</a>
    <a href="#b" style="position:absolute;left:38px;top:200px;width:20px;height:20px">b</a>
    <a href="#c" style="position:absolute;left:200px;top:30px;width:20px;height:20px">c</a>
    <a href="#d" style="position:absolute;left:200px;top:38px;width:20px;height:20px">d</a>`);
  expect((await tapLabels(page)).sort()).toEqual(['a "a"', 'a "b"', 'a "c"', 'a "d"']);
});

test('links inline in a sentence are exempt, and the same links alone are not', async ({ page }) => {
  await page.setContent(`${HEAD}<p style="padding:16px">See <a href="#a">A</a>, <a href="#b">B</a> or <a href="#c">C</a> for details.</p>`);
  await expectLayoutGuards(page, TT);
  await page.setContent(`${HEAD}<p style="padding:16px"><a href="#a">A</a> / <a href="#b">B</a> / <a href="#c">C</a></p>`);
  expect(await tapLabels(page)).toEqual(['a "A"', 'a "B"', 'a "C"']);
});

test('targets past the end of a scroll rail inside a clipping wrapper are still measured', async ({ page }) => {
  const links = Array.from({ length: 30 }, (_, i) => `<a href="#${i}" style="flex:0 0 20px;height:20px">${i}</a>`).join('');
  await page.setContent(`${HEAD}<div style="overflow:hidden"><div class="rail" style="display:flex;overflow-x:auto">${links}</div></div>`);
  // 30 links of 20px: those past 375px are reachable by scrolling the rail.
  expect((await checkLayout(page, { checks: ['tapTargets'] })).results.tapTargets).toHaveLength(30);
});

test.describe('touch detection on a wide viewport', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  const toolbar = `<div style="display:flex;padding:16px"><button style="width:24px;height:24px;padding:0">B</button><button style="width:24px;height:24px;padding:0">I</button></div>`;

  test('a mouse-only wide viewport skips tapTargets', async ({ page }) => {
    await page.setContent(`${HEAD}${toolbar}`);
    await expectLayoutGuards(page);
  });

  test('a touch screen (maxTouchPoints) turns tapTargets on', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }));
    await page.goto('/index');
    await page.setContent(`${HEAD}${toolbar}`);
    expect(await page.evaluate(() => [navigator.maxTouchPoints, matchMedia('(pointer: coarse)').matches])).toEqual([5, false]);
    expect(await tapLabels(page)).toEqual(['button "B"', 'button "I"']);
  });
});

test('4,000 links are checked in well under a second', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'timing bound is for Chromium');
  await page.setContent(`${HEAD}<ul>${Array.from({ length: 4000 }, (_, i) => `<li><a href="#${i}">L${i}</a></li>`).join('')}</ul>`);
  await page.evaluate(`window.__lg = ${runLayoutGuards.toString()}`);
  // Timed in the page: returning 4,000 offenders to Node costs more than the check.
  const [ms, n] = await page.evaluate(() => {
    const t = performance.now();
    const r = /** @type {any} */ (window).__lg({ checks: ['tapTargets'] });
    return [performance.now() - t, r.tapTargets.length];
  });
  expect(n).toBe(4000);
  expect(ms).toBeLessThan(500);
});

test('a deep tree is checked in well under a second', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'timing bound is for Chromium');
  const deep = '<div style="padding-left:1px">'.repeat(300) + '<a href="#">x</a>' + '</div>'.repeat(300);
  await page.setContent(`${HEAD}${deep.repeat(20)}`);
  await page.evaluate(`window.__lg = ${runLayoutGuards.toString()}`);
  const ms = await page.evaluate(() => {
    const t = performance.now();
    /** @type {any} */ (window).__lg({ checks: ['unreachableOverflow', 'clippedContent'] });
    return performance.now() - t;
  });
  expect(ms).toBeLessThan(500);
});
