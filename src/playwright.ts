import type { Page, TestType } from '@playwright/test';
import { runLayoutGuards as run } from './core';
import type * as core from './core';
import { CHECKS as checks, offendersOf as offenders, countOffenders as countAll, formatReport as format } from './report';
import type * as report from './report';

const defaultViewports = [320, 375, 414, 768];
const DEFAULT_HEIGHTS: Record<number, number> = { 320: 568, 375: 667, 414: 896, 768: 1024 };

type Viewport = { width: number; height: number };

function splitOptions(options: layoutGuardsPlaywright.PlaywrightLayoutOptions | undefined) {
  const o = Object.assign({}, options);
  const verbose = !!o.verbose;
  delete o.verbose;
  if (o.root != null && typeof o.root !== 'string') {
    throw new TypeError('layout-guards: in Playwright, `root` must be a CSS selector string');
  }
  return { core: o as core.LayoutGuardOptions, verbose };
}

function toViewport(v: number | { width: number; height?: number }): Viewport {
  if (typeof v === 'number') return { width: v, height: DEFAULT_HEIGHTS[v] || 800 };
  return { width: v.width, height: v.height || DEFAULT_HEIGHTS[v.width] || 800 };
}

// A namespace compiles to a plain `module.exports` object, so CommonJS and bundler consumers see no `__esModule` flag.
namespace layoutGuardsPlaywright {
  export type CheckName = core.CheckName;
  export type LayoutGuardOptions = core.LayoutGuardOptions;
  export type Box = core.Box;
  export type Culprit = core.Culprit;
  export type Offender = core.Offender;
  export type LayoutResults = core.LayoutResults;
  export type ReportMeta = report.ReportMeta;

  export interface PlaywrightLayoutOptions extends Omit<core.LayoutGuardOptions, 'root'> {
    /** A CSS selector: elements cannot cross into the page. */
    root?: string;
    /** Add each offender's selector path to the report. */
    verbose?: boolean;
  }

  export interface LayoutCheckResult {
    ok: boolean;
    count: number;
    results: core.LayoutResults;
    report: string;
    path: string;
    width: number;
    height: number;
  }

  export interface MatrixRoute {
    path: string;
    name?: string;
    options?: PlaywrightLayoutOptions;
  }

  export interface LayoutMatrixConfig {
    routes: Array<string | MatrixRoute>;
    /** Widths, or sizes. Default [320, 375, 414, 768]. */
    viewports?: Array<number | { width: number; height?: number }>;
    options?: PlaywrightLayoutOptions;
    /** Your test object, when it is extended with fixtures. Default: @playwright/test's. */
    test?: TestType<any, any>;
    /** describe() title. Default 'layout'. */
    title?: string;
    /** Runs after navigation, before the checks: log in, dismiss a banner, wait for data. */
    beforeCheck?: (page: Page, ctx: { route: MatrixRoute; viewport: Viewport }) => Promise<void> | void;
  }

  /** Run the checks in the page and return the results with a formatted report. */
  export async function checkLayout(page: Page, options?: PlaywrightLayoutOptions): Promise<LayoutCheckResult> {
    const { core, verbose } = splitOptions(options);
    // Typed loosely: Playwright's Unboxed<> recursion cannot resolve DOM types such as Element in the options.
    const results = await page.evaluate(run as (options: unknown) => core.LayoutResults, core as unknown);
    const meta = await page.evaluate(() => ({
      path: location.pathname + location.search,
      width: window.innerWidth,
      height: window.innerHeight,
    }));
    const count = countAll(results);
    return Object.assign({ ok: count === 0, count, results, report: format(results, Object.assign({ verbose }, meta)) }, meta);
  }

  /** Throws an Error carrying the report (and `layout`: the result) when any check finds an offender. */
  export async function expectLayoutGuards(page: Page, options?: PlaywrightLayoutOptions): Promise<LayoutCheckResult> {
    const res = await checkLayout(page, options);
    if (!res.ok) {
      const err: Error & { layout?: LayoutCheckResult } = new Error(
        'layout-guards found ' + res.count + ' layout offender' + (res.count === 1 ? '' : 's') + '\n\n' + res.report,
      );
      err.layout = res;
      throw err;
    }
    return res;
  }

  /** One test per route and viewport width. Pass your own `test` when it is extended with fixtures. */
  export function layoutMatrix(config: LayoutMatrixConfig): void {
    const c = config || ({} as LayoutMatrixConfig);
    const routes = c.routes || [];
    if (!routes.length) throw new Error('layout-guards: layoutMatrix needs at least one route');
    const test = c.test || (require('@playwright/test') as typeof import('@playwright/test')).test;
    const viewports = (c.viewports || defaultViewports).map(toViewport);
    test.describe(c.title || 'layout', () => {
      for (const route of routes) {
        const r = typeof route === 'string' ? { path: route } : route;
        for (const vp of viewports) {
          test((r.name || r.path) + ' @ ' + vp.width + 'px', async ({ page }: { page: Page }) => {
            await page.setViewportSize(vp);
            await page.goto(r.path);
            if (c.beforeCheck) await c.beforeCheck(page, { route: r, viewport: vp });
            await expectLayoutGuards(page, Object.assign({}, c.options, r.options));
          });
        }
      }
    });
  }

  export const DEFAULT_VIEWPORTS: number[] = defaultViewports;
  export const runLayoutGuards = run;
  export const CHECKS = checks;
  export const offendersOf = offenders;
  export const countOffenders = countAll;
  export const formatReport = format;
}

export = layoutGuardsPlaywright;
