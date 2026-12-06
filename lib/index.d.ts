export type CheckName = 'unreachableOverflow' | 'clippedContent' | 'scrollLock' | 'fixedOverlap' | 'tapTargets';

export interface LayoutGuardOptions {
  /** Checks to run. Default: all five. */
  checks?: CheckName[];
  /** Elements matching any of these selectors (and their descendants) are skipped. */
  exclude?: string | string[];
  /** Minimum tap target size in CSS px. Default 44 (44x44). */
  minTapSize?: number | { width: number; height: number };
  /** Allow ellipsis / line-clamp text whose title or aria-label carries the full text. Default true. */
  allowEllipsisWithTitle?: boolean;
  /** Only check elements inside this root (a selector, or an element in Cypress). Default: body. */
  root?: string | Element;
  /** Sub-pixel slack in px before something counts as out of bounds. Default 1. */
  tolerance?: number;
  /** Whether tapTargets runs: 'auto' (touch, coarse pointer or a viewport up to 768px wide), true or false. Default 'auto'. */
  touch?: 'auto' | boolean;
  /** Apply the WCAG 2.5.8 spacing exception to small targets. Default true. */
  tapSpacing?: boolean;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Culprit {
  /** CSS selector path of the ancestor (or fixed box) responsible. */
  selector: string;
  /** Short tag.class name, as used in the report. */
  label: string;
  /** The CSS that causes it, e.g. "overflow:hidden" or "position:fixed". */
  reason: string;
}

export interface Offender {
  check: CheckName;
  /** CSS selector path to the element. */
  selector: string;
  /** Short label: `button "Save"` or `table.billing-history`. */
  label: string;
  /** Bounding box in document coordinates. */
  box: Box;
  culprit: Culprit | null;
  /** How many px are cut, covered, out of reach, or missing from the tap size. */
  px: number;
  side: 'left' | 'right' | 'top' | 'bottom' | null;
  /** The text after the label in the report line. */
  message: string;
  /** fixedOverlap only: the share of the 3x3 probe points that are covered, 0 to 1. */
  covered?: number;
}

export type LayoutResults = Partial<Record<CheckName, Offender[]>>;

export interface ReportMeta {
  path?: string;
  url?: string;
  width?: number;
  /** Add each offender's selector path on its own line. */
  verbose?: boolean;
}

/** Runs in the browser. Pass `win` to check another window (Cypress passes the app's). */
export function runLayoutGuards(options?: LayoutGuardOptions, win?: Window): LayoutResults;
export const CHECKS: CheckName[];
export function offendersOf(results: LayoutResults): Offender[];
export function countOffenders(results: LayoutResults): number;
export function formatReport(results: LayoutResults, meta?: ReportMeta): string;
