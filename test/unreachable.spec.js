// @ts-check
// unreachableOverflow on both axes, against the viewport and against scroll
// containers that scroll from either side.
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, TALL, failing, labels } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });
const UO = { checks: /** @type {const} */ (['unreachableOverflow']) };

test.describe('top and bottom', () => {
  test('a flex-centred fixed modal taller than the screen cannot reach its top', async ({ page }) => {
    await page.setContent(`${HEAD}<div class="modal" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;overflow:auto">
      <div class="panel" style="background:#fff;border:1px solid;width:300px;height:1000px"><h2 style="margin:0">Terms</h2></div></div>`);
    const res = await checkLayout(page);
    expect(failing(res)).toEqual(['unreachableOverflow']);
    const o = res.results.unreachableOverflow[0];
    expect(o.label).toBe('div.panel');
    expect(o.side).toBe('top');
    expect(o.culprit.label).toBe('div.modal');
    expect(o.px).toBe(167);
    expect(o.message).toBe('starts 167px before the top edge of div.modal (overflow-y:auto), which cannot scroll that way');
  });

  test('the same modal aligned to the top scrolls to everything', async ({ page }) => {
    await page.setContent(`${HEAD}<div class="modal" style="position:fixed;inset:0;display:flex;align-items:flex-start;justify-content:center;overflow:auto">
      <div class="panel" style="background:#fff;border:1px solid;width:300px;height:1000px"><h2 style="margin:0">Terms</h2></div></div>`);
    await expectLayoutGuards(page);
  });

  test('a body centred as a flex column pushes a tall child above the document', async ({ page }) => {
    await page.setContent(`${HEAD}<style>body{display:flex;flex-direction:column;justify-content:center;height:100vh}</style>
      <div class="hero" style="flex:0 0 1000px;background:#eee"><h1 style="margin:0">Headline</h1></div>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.hero']);
    expect(res.results.unreachableOverflow[0].side).toBe('top');
    expect(res.results.unreachableOverflow[0].message).toBe('extends 167px past the top edge of the viewport, where the page cannot scroll');
  });

  test('a body centred as a flex row pushes a wide child past the left edge', async ({ page }) => {
    await page.setContent(`${HEAD}<style>body{display:flex;justify-content:center;height:100vh}</style>
      <div class="wide" style="flex:0 0 1000px;background:#eee">Wide</div>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.wide']);
    expect(res.results.unreachableOverflow[0].side).toBe('left');
    expect(res.results.unreachableOverflow[0].px).toBe(313);
  });

  test('a negative top margin collapsing through body reports the heading, not body', async ({ page }) => {
    await page.setContent(`${HEAD}<body style="background:#fafafa"><h1 class="title" style="margin-top:-40px;background:#eee">Page title</h1><p>Body</p></body>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['h1.title']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'top', px: 40, box: { y: -40 } });
  });

  test('a fixed sheet that runs past the bottom of the viewport is out of reach', async ({ page }) => {
    await page.setContent(`${HEAD}<div class="sheet" style="position:fixed;left:0;right:0;top:400px;height:400px;background:#fff;border-top:1px solid">
      <p style="margin:0">Sheet</p></div>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.sheet']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'bottom', px: 133 });
    expect(res.results.unreachableOverflow[0].message).toContain('inside a position:fixed box');
  });

  test('content below the viewport in the page flow is reachable', async ({ page }) => {
    await page.setContent(`${HEAD}${TALL}<p style="background:#eee">End</p>`);
    await expectLayoutGuards(page);
  });
});

test.describe('scroll containers that scroll from the far side', () => {
  const item = (cls, extra) =>
    `<div class="${cls}" style="flex:0 0 120px;min-height:60px;background:#dfe9f5;${extra}">${cls}</div>`;

  test('column-reverse: overflow at the top is reachable, at the bottom is not', async ({ page }) => {
    const items = Array.from({ length: 8 }, (_, i) => item('m' + i, '')).join('');
    await page.setContent(`${HEAD}<div class="log" style="display:flex;flex-direction:column-reverse;overflow-y:auto;height:300px">${items}</div>`);
    await expectLayoutGuards(page);
    await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.m0')).style.marginBottom = '-30px'));
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.m0']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'bottom', px: 30 });
    expect(res.results.unreachableOverflow[0].message).toMatch(/^ends 30px past the bottom edge of div\.log/);
  });

  test('row-reverse: overflow on the left is reachable, on the right is not', async ({ page }) => {
    const items = Array.from({ length: 6 }, (_, i) => item('s' + i, '')).join('');
    await page.setContent(`${HEAD}<div class="rail" style="display:flex;flex-direction:row-reverse;overflow-x:auto">${items}</div>`);
    await expectLayoutGuards(page, UO);
    await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.s0')).style.marginRight = '-30px'));
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.s0']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'right', px: 30 });
  });

  test('a right-to-left scroll container scrolls from the right', async ({ page }) => {
    const items = Array.from({ length: 6 }, (_, i) => item('s' + i, '')).join('');
    await page.setContent(`${HEAD}<div class="rail" dir="rtl" style="display:flex;overflow-x:auto">${items}</div>`);
    await expectLayoutGuards(page, UO);
    await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.s0')).style.marginRight = '-30px'));
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.s0']);
    expect(res.results.unreachableOverflow[0].side).toBe('right');
  });

  test('content past the end of a left-to-right scroll container is reachable, before its start is not', async ({ page }) => {
    const items = Array.from({ length: 6 }, (_, i) => item('s' + i, '')).join('');
    await page.setContent(`${HEAD}<div class="rail" style="display:flex;overflow-x:auto">${items}</div>`);
    await expectLayoutGuards(page, UO);
    await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.s0')).style.marginLeft = '-30px'));
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.s0']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'left', px: 30 });
  });
});

test.describe('right-to-left documents', () => {
  test('in an rtl document the right edge is the one the page cannot scroll past', async ({ page }) => {
    await page.setContent(`${HEAD}<body dir="rtl"><div class="hero" style="margin-right:-48px;background:#e8f0fe">Welcome</div>
      <div class="wide" style="width:600px;background:#eee">Wide but reachable to the left</div></body>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.hero']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'right', px: 48 });
  });

  test('in an rtl document a fixed box past the left edge is out of reach', async ({ page }) => {
    await page.setContent(`${HEAD}<body dir="rtl"><div class="bar" style="position:fixed;top:0;right:0;width:450px;height:44px;background:#eee">Bar</div></body>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.bar']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'left', px: 75 });
  });

  test('in an ltr document a fixed box past the right edge is out of reach', async ({ page }) => {
    await page.setContent(`${HEAD}<div class="bar" style="position:fixed;top:0;left:0;width:450px;height:44px;background:#eee">Bar</div>`);
    const res = await checkLayout(page, UO);
    expect(labels(res.results.unreachableOverflow)).toEqual(['div.bar']);
    expect(res.results.unreachableOverflow[0]).toMatchObject({ side: 'right', px: 75 });
  });
});
