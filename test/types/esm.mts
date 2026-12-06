// An ESM consumer: named and default imports from every entry point.
import lg, { runLayoutGuards, CHECKS, offendersOf, countOffenders, formatReport, type Offender, type LayoutResults } from 'layout-guards';
import pw, {
  checkLayout,
  expectLayoutGuards,
  layoutMatrix,
  DEFAULT_VIEWPORTS,
  CHECKS as PW_CHECKS,
  offendersOf as pwOffendersOf,
  countOffenders as pwCount,
  formatReport as pwFormat,
  runLayoutGuards as pwRun,
} from 'layout-guards/playwright';
import cy, { registerCheckLayout, runLayoutGuards as cyRun, formatReport as cyFormat } from 'layout-guards/cypress';

const results: LayoutResults = {};
const all: Offender[] = offendersOf(results);
const n: number = countOffenders(results) + pwCount(results) + lg.countOffenders(results);
const names: string[] = CHECKS.concat(PW_CHECKS, lg.CHECKS, pw.CHECKS);
const text: string = formatReport(results) + pwFormat(results) + cyFormat(results) + pw.formatReport(results);
const covered: number | undefined = all[0]?.covered;
const fns = [runLayoutGuards, pwRun, cyRun, lg.runLayoutGuards, checkLayout, expectLayoutGuards, layoutMatrix, pw.checkLayout, registerCheckLayout, cy.registerCheckLayout];
const widths: number[] = DEFAULT_VIEWPORTS.concat(pw.DEFAULT_VIEWPORTS);
export { all, n, names, text, covered, fns, widths, pwOffendersOf };
