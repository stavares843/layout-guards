import { test, expect } from '@playwright/test';
import { checkLayout, expectLayoutGuards } from '../dist/playwright';

test.use({ viewport: { width: 375, height: 667 } });

const failing = (res) => Object.keys(res.results).filter((k) => res.results[k].length);

test.describe('options', () => {
  test('exclude skips matching elements and their descendants', async ({ page }) => {
    await page.goto('/wide-table-broken');
    await expectLayoutGuards(page, { exclude: '.billing-history' });
    await page.goto('/ellipsis-broken');
    await expectLayoutGuards(page, { exclude: ['.name', '.summary'] });
  });

  test('exclude on a fixed bar stops it counting as a cover', async ({ page }) => {
    await page.goto('/bottom-bar-broken');
    await expectLayoutGuards(page, { exclude: 'nav.bottom-bar' });
  });

  test('checks limits the run to the named checks', async ({ page }) => {
    await page.goto('/bottom-bar-broken');
    const res = await expectLayoutGuards(page, { checks: ['scrollLock', 'tapTargets'] });
    expect(Object.keys(res.results).sort()).toEqual(['scrollLock', 'tapTargets']);
  });

  test('an unknown check name throws', async ({ page }) => {
    await page.goto('/tiny-icons-fixed');
    await expect(checkLayout(page, { checks: ['textOverlap'] })).rejects.toThrow(/unknown check "textOverlap"/);
  });

  test('an empty checks list throws instead of passing everything', async ({ page }) => {
    await page.goto('/wide-table-broken');
    await expect(checkLayout(page, { checks: [] })).rejects.toThrow(/checks is empty/);
  });

  test('minTapSize raises and lowers the bar', async ({ page }) => {
    await page.goto('/tiny-icons-fixed');
    const res = await checkLayout(page, { minTapSize: 50 });
    expect(res.results.tapTargets).toHaveLength(3);
    expect(res.results.tapTargets[0].message).toContain('44x44px, under the 50x50px minimum');
    await page.goto('/tiny-icons-broken');
    await expectLayoutGuards(page, { minTapSize: 24 });
    await expectLayoutGuards(page, { minTapSize: { width: 24, height: 20 } });
  });

  test('allowEllipsisWithTitle: false reports ellipsis even with a title', async ({ page }) => {
    await page.goto('/ellipsis-fixed');
    await expectLayoutGuards(page);
    const res = await checkLayout(page, { allowEllipsisWithTitle: false });
    expect(res.results.clippedContent.map((o) => o.culprit && o.culprit.reason).sort()).toEqual([
      'line-clamp:2',
      'text-overflow:ellipsis',
    ]);
  });

  test('root limits the element checks to a subtree', async ({ page }) => {
    await page.goto('/tiny-icons-broken');
    await expectLayoutGuards(page, { root: 'h1' });
    const res = await checkLayout(page, { root: '.toolbar' });
    expect(res.results.tapTargets).toHaveLength(3);
    await expect(checkLayout(page, { root: '.missing' })).rejects.toThrow(/root not found/);
  });

  test('root must be a selector string in Playwright', async ({ page }) => {
    await page.goto('/tiny-icons-fixed');
    // @ts-expect-error: an object is not a selector
    await expect(checkLayout(page, { root: {} })).rejects.toThrow(TypeError);
  });

  test('tapTargets runs on narrow or touch viewports only, unless touch is set', async ({ page }) => {
    await page.goto('/tiny-icons-broken');
    await expectLayoutGuards(page, { touch: false });
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectLayoutGuards(page);
    const res = await checkLayout(page, { touch: true });
    expect(failing(res)).toEqual(['tapTargets']);
  });

  test('an isolated small target passes on spacing unless tapSpacing is off', async ({ page }) => {
    await page.setContent(`
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <body style="margin:0"><button aria-label="Close" style="margin:40px;width:28px;height:28px;padding:0">x</button></body>`);
    await expectLayoutGuards(page);
    const res = await checkLayout(page, { tapSpacing: false });
    expect(res.results.tapTargets.map((o) => o.label)).toEqual(['button "Close"']);
  });

  test('a failure throws with the report and the result attached', async ({ page }) => {
    await page.goto('/wide-table-broken');
    const err = await expectLayoutGuards(page).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('layout-guards found 1 layout offender\n\n/wide-table-broken @ 375px');
    expect(err.message).toMatch(
      /✗ clippedContent {2}table\.billing-history {2}cut \d+px on the right by div\.card \(overflow:hidden\), no scroll path/
    );
    expect(err.layout.count).toBe(1);
    expect(err.layout.width).toBe(375);
  });

  test('verbose adds the selector path under each line', async ({ page }) => {
    await page.goto('/bottom-bar-broken');
    const res = await checkLayout(page, { verbose: true });
    expect(res.report).toContain('\n      at body > main > button');
  });

  test('scroll position is restored after the run', async ({ page }) => {
    await page.goto('/bottom-bar-fixed');
    await page.evaluate(() => window.scrollTo(0, 200));
    await checkLayout(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(200);
  });
});

test.describe('behaviour on inline pages', () => {
  const head = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box} body{margin:0;font:16px/1.5 sans-serif}</style>';
  const tall = '<div style="height:2000px">tall content</div>';

  test('a position:fixed body with content below the fold is a scroll lock', async ({ page }) => {
    await page.setContent(`${head}<body style="position:fixed;top:0;left:0;right:0">${tall}</body>`);
    const res = await checkLayout(page, { checks: ['scrollLock'] });
    expect(res.results.scrollLock).toHaveLength(1);
    expect(res.results.scrollLock[0].culprit.reason).toBe('position:fixed');
  });

  test('a dialog opened with showModal excuses the scroll lock', async ({ page }) => {
    await page.setContent(
      `${head}<body style="overflow:hidden">${tall}<dialog><p>Confirm?</p><button style="width:88px;height:44px">OK</button></dialog></body>`
    );
    await expect(checkLayout(page, { checks: ['scrollLock'] }).then((r) => r.count)).resolves.toBe(1);
    await page.evaluate(() => document.querySelector('dialog').showModal());
    await expectLayoutGuards(page);
  });

  test('gutter rows with negative margins and padding are not clipped content', async ({ page }) => {
    await page.setContent(`${head}<div style="overflow:hidden;padding:0 8px">
      <div class="row" style="display:flex;margin:0 -15px">
        <div style="flex:1;padding:0 15px"><p>Column one</p></div>
        <div style="flex:1;padding:0 15px"><p>Column two</p></div>
      </div></div>`);
    await expectLayoutGuards(page);
  });

  test('an absolute menu escapes an overflow:hidden parent that does not contain it', async ({ page }) => {
    await page.setContent(`${head}<div style="position:relative;padding:16px">
      <div style="overflow:hidden;height:44px">
        <button style="width:120px;height:44px">Options</button>
        <ul style="position:absolute;top:60px;left:16px;margin:0;padding:8px;background:#fff;border:1px solid #ccc;list-style:none">
          <li>Rename</li><li>Duplicate</li><li>Archive</li></ul>
      </div></div>`);
    await expectLayoutGuards(page);
  });

  test('the same menu inside a positioned overflow:hidden parent is cut', async ({ page }) => {
    await page.setContent(`${head}<div style="padding:16px">
      <div class="menu-host" style="position:relative;overflow:hidden;height:44px">
        <button style="width:120px;height:44px">Options</button>
        <ul class="menu" style="position:absolute;top:30px;left:0;margin:0;padding:8px;background:#fff;border:1px solid #ccc;list-style:none">
          <li>Rename</li><li>Duplicate</li><li>Archive</li></ul>
      </div></div>`);
    const res = await checkLayout(page);
    expect(failing(res)).toEqual(['clippedContent']);
    expect(res.results.clippedContent[0].label).toBe('ul.menu');
    expect(res.results.clippedContent[0].side).toBe('bottom');
  });

  test('an off-canvas drawer parked fully off screen is ignored', async ({ page }) => {
    await page.setContent(`${head}<nav style="position:fixed;top:0;left:0;width:280px;height:100%;transform:translateX(-100%);background:#333">
      <a href="#a" style="display:block;height:44px;color:#fff">Home</a></nav><p>Body text</p>`);
    await expectLayoutGuards(page);
  });

  test('a long unbreakable word cut by a card is reported as text', async ({ page }) => {
    await page.setContent(`${head}<div class="card" style="overflow:hidden;margin:16px;border:1px solid #ccc">
      <p class="ref">Reference: ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOP</p></div>`);
    const res = await checkLayout(page);
    expect(failing(res)).toEqual(['clippedContent']);
    const o = res.results.clippedContent[0];
    expect(o.label).toMatch(/^p\.ref "Reference:/);
    expect(o.message).toMatch(/^text cut \d+px on the right by div\.card/);
  });

  test('an image cropped by overflow:hidden is reported, and exclude accepts the crop', async ({ page }) => {
    const svg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='200'%3E%3Crect width='600' height='200' fill='%2389a'/%3E%3C/svg%3E";
    await page.setContent(`${head}<div class="hero" style="overflow:hidden;height:200px"><img class="cover" src="${svg}" width="600" height="200"></div>`);
    await page.waitForFunction(() => document.querySelector('img').complete);
    const res = await checkLayout(page);
    expect(res.results.clippedContent.map((o) => o.label)).toEqual(['img.cover']);
    await expectLayoutGuards(page, { exclude: '.hero img' });
  });

  test('a right-to-left scrolling carousel is reachable', async ({ page }) => {
    await page.setContent(`${head}<div dir="rtl" style="overflow-x:auto"><div style="display:flex;gap:12px">
      <div style="flex:0 0 80%;height:120px;background:#dfe9f5">one</div>
      <div style="flex:0 0 80%;height:120px;background:#dfe9f5">two</div></div></div>`);
    await expectLayoutGuards(page);
  });

  test('content before the start of a scroll container is unreachable', async ({ page }) => {
    await page.setContent(`${head}<div class="rail" style="overflow-x:auto;margin:16px"><div style="display:flex">
      <div class="first" style="flex:0 0 200px;margin-left:-60px;height:80px;background:#dfe9f5">first</div>
      <div style="flex:0 0 200px;height:80px;background:#e5dff5">second</div></div></div>`);
    const res = await checkLayout(page);
    expect(failing(res)).toEqual(['unreachableOverflow']);
    expect(res.results.unreachableOverflow[0].label).toBe('div.first');
    expect(res.results.unreachableOverflow[0].culprit.label).toBe('div.rail');
  });

  test('a fixed overlay with pointer-events:none does not cover anything', async ({ page }) => {
    await page.setContent(`${head}<main style="padding:16px"><button style="width:100px;height:44px">Pay</button></main>
      <div style="position:fixed;inset:0;pointer-events:none;background:rgba(0,0,0,.05)"></div>`);
    await expectLayoutGuards(page);
  });

  test('a cookie banner over the page covers the control under it', async ({ page }) => {
    await page.setContent(`${head}<main style="padding:16px">${tall}<button style="width:100px;height:44px">Pay</button></main>
      <div class="cookie-banner" style="position:fixed;left:0;right:0;bottom:0;height:120px;background:#fff;border-top:1px solid #ccc">
      <button style="width:100px;height:44px">Accept</button></div>`);
    const res = await checkLayout(page);
    expect(failing(res)).toEqual(['fixedOverlap']);
    expect(res.results.fixedOverlap.map((o) => o.label)).toEqual(['button "Pay"']);
    expect(res.results.fixedOverlap[0].culprit.label).toBe('div.cookie-banner');
  });

  test('a sticky header does not cover controls scrolled to the middle', async ({ page }) => {
    await page.setContent(`${head}<header style="position:sticky;top:0;height:56px;background:#eee">Title</header>
      <main style="padding:16px">${tall.replace('2000px', '600px')}<button style="width:100px;height:44px">Next</button>${tall.replace('2000px', '600px')}</main>`);
    await expectLayoutGuards(page);
  });
});

test.describe('tap targets out of sight', () => {
  test('targets in a collapsed menu or parked off screen are not measured', async ({ page }) => {
    // Fixed widths keep the links' centres under 44px apart in any font; with plain text links a wide
    // default font (WebKit on Linux) spaces "Three" far enough from "Two" to pass the spacing exemption.
    await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <style>.menu a{display:inline-block;width:28px}</style>
      <body style="margin:0">
      <div class="menu" style="height:0;overflow:hidden"><a href="#a">One</a> <a href="#b">Two</a> <a href="#c">Three</a></div>
      <div style="position:absolute;left:-9999px"><a href="#d">Four</a> <a href="#e">Five</a></div>
      <p>Content</p></body>`);
    await expectLayoutGuards(page);
    await page.evaluate(() => (document.querySelector('.menu').style.height = 'auto'));
    const res = await checkLayout(page, { checks: ['tapTargets'] });
    expect(res.results.tapTargets.map((o) => o.label)).toEqual(['a "One"', 'a "Two"', 'a "Three"']);
  });
});
