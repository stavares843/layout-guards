import type { Page, TestType } from '@playwright/test';
import type { LayoutGuardOptions, LayoutResults } from './index';

export * from './index';

export interface PlaywrightLayoutOptions extends Omit<LayoutGuardOptions, 'root'> {
  /** A CSS selector: elements cannot cross into the page. */
  root?: string;
  /** Add each offender's selector path to the report. */
  verbose?: boolean;
}

export interface LayoutCheckResult {
  ok: boolean;
  count: number;
  results: LayoutResults;
  report: string;
  path: string;
  width: number;
  height: number;
}

export function checkLayout(page: Page, options?: PlaywrightLayoutOptions): Promise<LayoutCheckResult>;
/** Throws an Error carrying the report (and `layout`: the result) when any check finds an offender. */
export function expectLayoutGuards(page: Page, options?: PlaywrightLayoutOptions): Promise<LayoutCheckResult>;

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
  beforeCheck?: (page: Page, ctx: { route: MatrixRoute; viewport: { width: number; height: number } }) => Promise<void> | void;
}

export function layoutMatrix(config: LayoutMatrixConfig): void;
export const DEFAULT_VIEWPORTS: number[];
