// @ts-check
// layoutMatrix generates one test per route and width.
const { test } = require('@playwright/test');
const { layoutMatrix } = require('../dist/playwright');

layoutMatrix({
  test,
  title: 'layoutMatrix over the fixed twins',
  routes: ['/wide-table-fixed', '/bottom-bar-fixed', { path: '/tiny-icons-fixed', name: 'toolbar' }, '/modal-open'],
  viewports: [320, 375],
});

layoutMatrix({
  test,
  title: 'layoutMatrix with per-route options and beforeCheck',
  routes: [{ path: '/bottom-bar-broken', options: { exclude: 'nav.bottom-bar' } }],
  viewports: [{ width: 320, height: 480 }],
  beforeCheck: async (page) => {
    await page.locator('main').waitFor();
  },
});
