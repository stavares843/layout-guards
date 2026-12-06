// @ts-check
const { test, expect } = require('@playwright/test');
const { checkLayout, expectLayoutGuards } = require('../dist/playwright');
const { HEAD, TALL } = require('./helpers');

test.use({ viewport: { width: 375, height: 667 } });
const SL = { checks: /** @type {const} */ (['scrollLock']) };
const lockOf = async (page) => (await checkLayout(page, SL)).results.scrollLock;

test.describe('which box scrolls', () => {
  test('html overflow:hidden with body as the scroller is an app shell, not a lock', async ({ page }) => {
    await page.setContent(`${HEAD}<style>html{overflow:hidden;height:100%}body{overflow:auto;height:100%}</style>${TALL}`);
    await expectLayoutGuards(page);
  });

  test('html overflow:hidden with an unbounded body is a lock', async ({ page }) => {
    await page.setContent(`${HEAD}<style>html{overflow:hidden;height:100%}body{overflow:auto}</style>${TALL}`);
    const lock = await lockOf(page);
    expect(lock).toHaveLength(1);
    expect(lock[0].culprit).toMatchObject({ label: 'html', reason: 'overflow-y:hidden' });
  });

  test('body overflow:hidden at viewport height under a scrolling html is a lock on body', async ({ page }) => {
    await page.setContent(`${HEAD}<style>html{overflow:auto;height:100%}body{overflow:hidden;height:100%}</style>${TALL}`);
    const lock = await lockOf(page);
    expect(lock).toHaveLength(1);
    expect(lock[0]).toMatchObject({ label: 'document', side: 'bottom', culprit: { label: 'body', reason: 'overflow-y:hidden' } });
    expect(lock[0].message).toMatch(/^page cannot scroll \(overflow-y:hidden on body\), \d+px of content below the viewport/);
  });

  test('overflow:hidden on a page with nothing below the viewport is not a lock', async ({ page }) => {
    await page.setContent(`${HEAD}<body style="overflow:hidden"><p>Short page</p></body>`);
    await expectLayoutGuards(page);
  });

  test('a position:fixed body is a lock', async ({ page }) => {
    await page.setContent(`${HEAD}<body style="position:fixed;top:0;left:0;right:0">${TALL}</body>`);
    expect((await lockOf(page))[0].culprit).toMatchObject({ label: 'body', reason: 'position:fixed' });
  });
});

test.describe('only a modal dialog excuses a lock', () => {
  const locked = `${HEAD}<style>body{overflow:hidden}</style>${TALL}`;

  test('a cookie banner with role=dialog does not', async ({ page }) => {
    await page.setContent(`${locked}<div role="dialog" aria-label="Cookies" style="position:fixed;bottom:0;left:0;right:0;height:80px;background:#fff">We use cookies</div>`);
    expect(await lockOf(page)).toHaveLength(1);
  });

  test('a dialog opened with show() does not; one opened with showModal() does', async ({ page }) => {
    await page.setContent(`${locked}<dialog style="position:fixed;top:0">Toast</dialog>`);
    await page.evaluate(() => document.querySelector('dialog').show());
    expect(await lockOf(page)).toHaveLength(1);
    await page.evaluate(() => {
      const d = document.querySelector('dialog');
      d.close();
      d.showModal();
    });
    expect(await lockOf(page)).toHaveLength(0);
  });

  test('a visible aria-modal dialog does; a hidden one does not', async ({ page }) => {
    await page.setContent(`${locked}<div class="d" role="dialog" aria-modal="true" style="position:fixed;top:40px;left:20px;right:20px;height:200px;background:#fff">Subscribe?</div>`);
    expect(await lockOf(page)).toHaveLength(0);
    await page.evaluate(() => (/** @type {HTMLElement} */ (document.querySelector('.d')).style.display = 'none'));
    expect(await lockOf(page)).toHaveLength(1);
  });
});
