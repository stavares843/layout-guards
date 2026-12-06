/// <reference types="cypress" preserve="true" />
import { runLayoutGuards as run } from './core';
import type * as core from './core';
import { countOffenders, formatReport as format } from './report';

// A namespace compiles to a plain `module.exports` object, so CommonJS and bundler consumers see no `__esModule` flag.
namespace layoutGuardsCypress {
  export interface CypressLayoutOptions extends core.LayoutGuardOptions {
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
    results: core.LayoutResults;
    report: string;
    path: string;
    width: number;
    height: number;
  }

  /** Adds `cy.checkLayout(options)`. Runs on load inside Cypress; exported to register explicitly. */
  export function registerCheckLayout(Cy: Cypress.Cypress): void {
    Cy.Commands.add('checkLayout', (options?: CypressLayoutOptions) => {
      const o = Object.assign({}, options);
      const failOnOffenders = o.failOnOffenders !== false;
      const log = o.log !== false;
      const verbose = !!o.verbose;
      delete o.failOnOffenders;
      delete o.log;
      delete o.verbose;
      return cy.window({ log: false }).then((win) => {
        const results = run(o, win);
        const meta = { path: win.location.pathname + win.location.search, width: win.innerWidth, height: win.innerHeight };
        const count = countOffenders(results);
        const report = format(results, Object.assign({ verbose }, meta));
        if (log) {
          Cy.log({
            name: 'checkLayout',
            message: count ? count + ' offender' + (count === 1 ? '' : 's') : 'ok',
            consoleProps: () => ({ results, report }),
          });
        }
        if (count && failOnOffenders) {
          throw new Error('layout-guards found ' + count + ' layout offender' + (count === 1 ? '' : 's') + '\n\n' + report);
        }
        return Object.assign({ ok: count === 0, count, results, report }, meta);
      });
    });
  }

  export const runLayoutGuards = run;
  export const formatReport = format;
}

if (typeof Cypress !== 'undefined' && Cypress.Commands) layoutGuardsCypress.registerCheckLayout(Cypress);

declare global {
  namespace Cypress {
    interface Chainable<Subject = any> {
      /** Run layout-guards on the app window; fails with a report when anything is found. */
      checkLayout(options?: layoutGuardsCypress.CypressLayoutOptions): Chainable<layoutGuardsCypress.CypressLayoutResult>;
    }
  }
}

export = layoutGuardsCypress;
