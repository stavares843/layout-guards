'use strict';

const { runLayoutGuards } = require('./core');
const { countOffenders, formatReport } = require('./report');

/**
 * Add `cy.checkLayout(options)`. Called automatically when this module is
 * loaded inside Cypress; exported so it can be registered explicitly.
 */
function registerCheckLayout(Cy) {
  Cy.Commands.add('checkLayout', (options) => {
    const o = Object.assign({}, options);
    const failOnOffenders = o.failOnOffenders !== false;
    const log = o.log !== false;
    const verbose = !!o.verbose;
    delete o.failOnOffenders;
    delete o.log;
    delete o.verbose;
    return cy.window({ log: false }).then((win) => {
      const results = runLayoutGuards(o, win);
      const meta = { path: win.location.pathname + win.location.search, width: win.innerWidth, height: win.innerHeight };
      const count = countOffenders(results);
      const report = formatReport(results, Object.assign({ verbose }, meta));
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

if (typeof Cypress !== 'undefined' && Cypress.Commands) registerCheckLayout(Cypress);

module.exports = { registerCheckLayout, runLayoutGuards, formatReport };
