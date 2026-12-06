// Smoke test of cy.checkLayout against the same fixtures the Playwright suite uses.
import type { CheckName } from 'layout-guards';

const CASES: [string, CheckName, string][] = [
  ['wide-table', 'clippedContent', 'table.billing-history'],
  ['negative-margin', 'unreachableOverflow', 'div.hero'],
  ['scroll-lock', 'scrollLock', 'document'],
  ['bottom-bar', 'fixedOverlap', 'button "Save"'],
  ['tiny-icons', 'tapTargets', 'button "Bold"'],
];

for (const width of [320, 375]) {
  describe(`cy.checkLayout @ ${width}px`, () => {
    beforeEach(() => cy.viewport(width, width === 320 ? 568 : 667));

    for (const [name, check, label] of CASES) {
      it(`${name}: broken page reports ${check}`, () => {
        cy.visit(`/${name}-broken`);
        cy.checkLayout({ failOnOffenders: false }).then((res) => {
          expect(res.ok).to.equal(false);
          expect(res.width).to.equal(width);
          expect(res.results[check]!.map((o) => o.label)).to.include(label);
          expect(res.report).to.contain(`/${name}-broken @ ${width}px`);
        });
      });

      it(`${name}: fixed twin passes`, () => {
        cy.visit(`/${name}-fixed`);
        cy.checkLayout().its('ok').should('equal', true);
      });
    }

    it('fails the test with the report when there are offenders', (done) => {
      cy.on('fail', (err: Error) => {
        expect(err.message).to.contain('layout-guards found 1 layout offender');
        expect(err.message).to.contain('✗ clippedContent  table.billing-history');
        done();
      });
      cy.visit('/wide-table-broken');
      cy.checkLayout();
    });
  });
}
