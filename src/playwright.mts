import cjs from './playwright.js';

export const {
  checkLayout,
  expectLayoutGuards,
  layoutMatrix,
  DEFAULT_VIEWPORTS,
  runLayoutGuards,
  CHECKS,
  offendersOf,
  countOffenders,
  formatReport,
} = cjs;
export type {
  CheckName,
  LayoutGuardOptions,
  Box,
  Culprit,
  Offender,
  LayoutResults,
  ReportMeta,
  PlaywrightLayoutOptions,
  LayoutCheckResult,
  MatrixRoute,
  LayoutMatrixConfig,
} from './playwright.js';
export default cjs;
