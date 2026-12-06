// @ts-check
// Boxes entirely outside their clip, or outside the viewport on a side the
// page cannot scroll to. They are reported unless something says they were
// parked there on purpose; each signal is shown passing, and the same box
// without it reported.
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });

const setStyle = (page, sel, css) =>
  page.evaluate(([s, c]) => /** @type {HTMLElement} */ (document.querySelector(s)).style.cssText += c, [sel, css]);

test('a button wrapped entirely below a fixed-height card is reported', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="card" style="overflow:hidden;height:60px;border:1px solid #ccc;padding:8px">
    <p style="margin:0">Line one of the card</p>
    <button class="buy" style="display:block;margin-top:30px;width:200px;height:44px">Buy now</button></div>`);
  const res = await checkLayout(page);
  expect(failing(res)).toEqual(['clippedContent']);
  expect(res.results.clippedContent[0]).toMatchObject({
    label: 'button "Buy now"',
    side: 'bottom',
    culprit: { label: 'div.card', reason: 'overflow:hidden' },
    message: 'entirely past the bottom edge of div.card (overflow:hidden), no scroll path',
  });
});

test('a flex column entirely past the right edge with body overflow-x:hidden is reported', async ({ page }) => {
  await page.setContent(`${HEAD}<style>body{overflow-x:hidden}</style><div style="display:flex">
    <div style="flex:0 0 375px;background:#eee">Column A</div>
    <div class="colB" style="flex:0 0 375px;background:#ddf"><button style="width:120px;height:44px">Checkout</button></div></div>`);
  const res = await checkLayout(page);
  expect(failing(res)).toEqual(['unreachableOverflow']);
  expect(res.results.unreachableOverflow[0]).toMatchObject({ label: 'div.colB', side: 'right', px: 375, culprit: { label: 'body' } });
});

test('the same column is reachable when the page can scroll sideways', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="display:flex">
    <div style="flex:0 0 375px;background:#eee">Column A</div>
    <div class="colB" style="flex:0 0 375px;background:#ddf"><button style="width:120px;height:44px">Checkout</button></div></div>`);
  await expectLayoutGuards(page, { checks: ['unreachableOverflow', 'clippedContent'] });
});

test('in-flow content entirely past the left edge is reported; far past it is parked', async ({ page }) => {
  await page.setContent(`${HEAD}<p class="gone" style="margin:0 0 0 -500px;width:300px;background:#eee">Gone</p>`);
  const res = await checkLayout(page, { checks: ['unreachableOverflow'] });
  expect(res.results.unreachableOverflow[0]).toMatchObject({
    label: 'p.gone',
    side: 'left',
    px: 500,
    message: 'is entirely past the left edge of the viewport, where the page cannot scroll',
  });
  await setStyle(page, '.gone', 'margin-left:-9999px');
  await expectLayoutGuards(page);
});

test('a box entirely outside that paints nothing is not reported', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="card" style="overflow:hidden;height:40px"><p style="margin:0">Visible</p>
    <div class="spacer" style="height:20px;margin-top:40px"></div></div>`);
  await expectLayoutGuards(page);
  await setStyle(page, '.spacer', 'background:#eee');
  const res = await checkLayout(page);
  expect(labels(res.results.clippedContent)).toEqual(['div.spacer']);
});

test('a collapsed menu is parked; a short one hiding its items is not', async ({ page }) => {
  const links = '<a href="#1" style="display:block;height:44px">One</a><a href="#2" style="display:block;height:44px">Two</a>';
  await page.setContent(`${HEAD}<nav class="menu" style="overflow:hidden;height:0">${links}</nav><p>Content</p>`);
  await expectLayoutGuards(page);
  await page.setContent(`${HEAD}<nav class="menu" style="overflow:hidden;height:0;width:0">${links}</nav><p>Content</p>`);
  await expectLayoutGuards(page);
  await page.setContent(`${HEAD}<nav class="menu" style="overflow:hidden;height:44px">${links}</nav><p>Content</p>`);
  const res = await checkLayout(page);
  expect(labels(res.results.clippedContent)).toEqual(['a "Two"']);
});

test('a skip link positioned above the page is parked; the same link in flow is not', async ({ page }) => {
  await page.setContent(`${HEAD}<a class="skip" href="#main" style="position:absolute;top:-60px;left:0;padding:12px">Skip to content</a><main id="main">Main</main>`);
  await expectLayoutGuards(page);
  await page.setContent(`${HEAD}<a class="skip" href="#main" style="display:block;margin-top:-80px;padding:12px">Skip to content</a><main id="main">Main</main>`);
  const res = await checkLayout(page, { checks: ['unreachableOverflow'] });
  expect(res.results.unreachableOverflow[0]).toMatchObject({ label: 'a "Skip to content"', side: 'top' });
});

test('an absolutely positioned panel parked outside its clip is not reported', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="host" style="position:relative;overflow:hidden;height:44px">
    <ul class="menu" style="position:absolute;top:60px;margin:0;background:#fff;border:1px solid"><li>One</li></ul></div>`);
  await expectLayoutGuards(page);
});

test('a transform-based carousel parks its other slides', async ({ page }) => {
  const slides = ['one', 'two', 'three'].map((t) => `<div class="slide" style="flex:0 0 100%;height:120px;background:#dfe9f5"><a href="#${t}">${t}</a></div>`).join('');
  await page.setContent(`${HEAD}<div class="slider" style="overflow:hidden"><div class="track" style="display:flex;transform:translateX(-100%)">${slides}</div></div>`);
  await expectLayoutGuards(page);
  // The same track moved by a relative offset instead: nothing says it is parked.
  await setStyle(page, '.track', 'transform:none;position:relative;left:-100%');
  const res = await checkLayout(page, { checks: ['clippedContent'] });
  expect(res.results.clippedContent.map((o) => [o.label, o.side])).toEqual([['div.track', 'left']]);
  expect(res.results.clippedContent[0].message).toMatch(/^entirely past the left edge of div\.slider/);
});

test('the individual translate property counts as a transform', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="slider" style="overflow:hidden"><div class="track" style="display:flex;translate:-100% 0">
    <div style="flex:0 0 100%;height:80px;background:#dfe9f5">one</div><div style="flex:0 0 100%;height:80px;background:#e5dff5">two</div></div></div>`);
  await expectLayoutGuards(page);
});

test('image replacement with text-indent is parked', async ({ page }) => {
  await page.setContent(`${HEAD}<a class="logo" href="/" style="display:block;width:120px;height:44px;overflow:hidden;white-space:nowrap;text-indent:100%;background:#123">Brand</a>`);
  await expectLayoutGuards(page);
  await page.setContent(`${HEAD}<div style="overflow:hidden;width:120px;height:44px;text-indent:100%;white-space:nowrap;background:#123"><span>Brand</span></div>`);
  await expectLayoutGuards(page);
});

test('text running entirely below a clip from a short box is reported as text', async ({ page }) => {
  await page.setContent(`${HEAD}<div class="box" style="overflow:hidden;height:40px"><p class="note" style="margin:0;height:20px"><br><br><br>Read me</p></div>`);
  const res = await checkLayout(page);
  expect(failing(res)).toEqual(['clippedContent']);
  expect(res.results.clippedContent[0]).toMatchObject({
    label: 'p.note "Read me"',
    side: 'bottom',
    message: 'text entirely past the bottom edge of div.box (overflow:hidden), no scroll path',
  });
});

test('content entirely before the start of a scroll container is parked', async ({ page }) => {
  await page.setContent(`${HEAD}<div style="overflow-x:auto"><div style="display:flex">
    <div style="flex:0 0 100px;margin:0 100px 0 -100px;height:40px;background:#dfe9f5">before</div>
    <div style="flex:0 0 200px;height:40px;background:#e5dff5">first</div></div></div>`);
  await expectLayoutGuards(page);
});

test('a fixed drawer translated off screen, and one parked with a negative offset, pass', async ({ page }) => {
  await page.setContent(`${HEAD}
    <nav style="position:fixed;top:0;left:0;width:280px;height:100%;transform:translateX(-100%);background:#333"><a href="#a" style="display:block;height:44px;color:#fff">Home</a></nav>
    <nav style="position:fixed;top:0;right:-300px;width:280px;height:100%;background:#333"><a href="#b" style="display:block;height:44px;color:#fff">Account</a></nav>
    <p>Body text</p>`);
  await expectLayoutGuards(page);
});
