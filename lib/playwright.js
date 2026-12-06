'use strict';

const { runLayoutGuards } = require('./core');
const { CHECKS, offendersOf, countOffenders, formatReport } = require('./report');

const DEFAULT_VIEWPORTS = [320, 375, 414, 768];
const DEFAULT_HEIGHTS = { 320: 568, 375: 667, 414: 896, 768: 1024 };

function splitOptions(options) {
  const o = Object.assign({}, options);
  const verbose = !!o.verbose;
  delete o.verbose;
  if (o.root != null && typeof o.root !== 'string') {
    throw new TypeError('layout-guards: in Playwright, `root` must be a CSS selector string');
  }
  return { core: o, verbose };
}

/** Run the checks in the page and return the results with a formatted report. */
async function checkLayout(page, options) {
  const { core, verbose } = splitOptions(options);
  const results = await page.evaluate(runLayoutGuards, core);
  const meta = await page.evaluate(() => ({
    path: location.pathname + location.search,
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const count = countOffenders(results);
  return Object.assign({ ok: count === 0, count, results, report: formatReport(results, Object.assign({ verbose }, meta)) }, meta);
}

/** Like checkLayout, but throws with the report when there is any offender. */
async function expectLayoutGuards(page, options) {
  const res = await checkLayout(page, options);
  if (!res.ok) {
    const err = new Error('layout-guards found ' + res.count + ' layout offender' + (res.count === 1 ? '' : 's') + '\n\n' + res.report);
    err.layout = res;
    throw err;
  }
  return res;
}

function toViewport(v) {
  if (typeof v === 'number') return { width: v, height: DEFAULT_HEIGHTS[v] || 800 };
  return { width: v.width, height: v.height || DEFAULT_HEIGHTS[v.width] || 800 };
}

/**
 * Generate one test per route and viewport width. Pass your own `test` when
 * it is extended with fixtures; otherwise @playwright/test's is used.
 */
function layoutMatrix(config) {
  const c = config || {};
  const routes = c.routes || [];
  if (!routes.length) throw new Error('layout-guards: layoutMatrix needs at least one route');
  const test = c.test || require('@playwright/test').test;
  const viewports = (c.viewports || DEFAULT_VIEWPORTS).map(toViewport);
  test.describe(c.title || 'layout', () => {
    for (const route of routes) {
      const r = typeof route === 'string' ? { path: route } : route;
      for (const vp of viewports) {
        test((r.name || r.path) + ' @ ' + vp.width + 'px', async ({ page }) => {
          await page.setViewportSize(vp);
          await page.goto(r.path);
          if (c.beforeCheck) await c.beforeCheck(page, { route: r, viewport: vp });
          await expectLayoutGuards(page, Object.assign({}, c.options, r.options));
        });
      }
    }
  });
}

module.exports = {
  checkLayout,
  expectLayoutGuards,
  layoutMatrix,
  DEFAULT_VIEWPORTS,
  runLayoutGuards,
  CHECKS,
  offendersOf,
  countOffenders,
  formatReport,
};
