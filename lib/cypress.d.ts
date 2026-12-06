/// <reference types="cypress" />
import type { LayoutGuardOptions, LayoutResults } from './index';

export { runLayoutGuards, formatReport } from './index';

export interface CypressLayoutOptions extends LayoutGuardOptions {
  /** Fail the test when any check finds an offender. Default true. */
  failOnOffenders?: boolean;
  /** Write a line to the command log. Default true. */
  log?: boolean;
  /** Add each offender's selector path to the report. */
  verbose?: boolean;
}

export interface CypressLayoutResult {
  ok: boolean;
  count: number;
  results: LayoutResults;
  report: string;
  path: string;
  width: number;
  height: number;
}

export function registerCheckLayout(cypress: Cypress.Cypress): void;

declare global {
  namespace Cypress {
    interface Chainable<Subject = any> {
      /** Run layout-guards on the app window; fails with a report when anything is found. */
      checkLayout(options?: CypressLayoutOptions): Chainable<CypressLayoutResult>;
    }
  }
}
