import { runLayoutGuards as run } from './core';
import type * as core from './core';
import { CHECKS as checks, offendersOf as offenders, countOffenders as count, formatReport as format } from './report';
import type * as report from './report';

// A namespace compiles to a plain `module.exports` object, so CommonJS and bundler consumers see no `__esModule` flag.
namespace layoutGuards {
  export type CheckName = core.CheckName;
  export type LayoutGuardOptions = core.LayoutGuardOptions;
  export type Box = core.Box;
  export type Culprit = core.Culprit;
  export type Offender = core.Offender;
  export type LayoutResults = core.LayoutResults;
  export type ReportMeta = report.ReportMeta;

  /** Runs in the browser. Pass `win` to check another window (Cypress passes the app's). */
  export const runLayoutGuards = run;
  export const CHECKS = checks;
  export const offendersOf = offenders;
  export const countOffenders = count;
  export const formatReport = format;
}

export = layoutGuards;
