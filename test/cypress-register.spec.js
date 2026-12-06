// @ts-check
// Unit test of the Cypress command registration with a stand-in Cypress
// object. test/cypress/ runs the real command against the fixtures.
const { test, expect } = require('@playwright/test');

function fakeCypress() {
  const commands = {};
  const logs = [];
  return {
    commands,
    logs,
    Commands: { add: (name, fn) => (commands[name] = fn) },
    log: (entry) => logs.push(entry),
  };
}

test('requiring the module outside Cypress registers nothing and throws nothing', () => {
  const mod = require('../dist/cypress');
  expect(typeof mod.registerCheckLayout).toBe('function');
  expect(typeof mod.runLayoutGuards).toBe('function');
});

test('registerCheckLayout adds checkLayout, which runs the core on cy.window()', async () => {
  const { registerCheckLayout } = require('../dist/cypress');
  const Cy = fakeCypress();
  registerCheckLayout(Cy);
  expect(Object.keys(Cy.commands)).toEqual(['checkLayout']);

  // A window stand-in for an empty page: scrollLock runs and finds nothing.
  let windowArg;
  global.cy = {
    window: (opts) => {
      windowArg = opts;
      return { then: (fn) => fn(emptyWindow()) };
    },
  };
  try {
    const res = Cy.commands.checkLayout({ checks: ['scrollLock'] });
    expect(windowArg).toEqual({ log: false });
    expect(res.ok).toBe(true);
    expect(res.report).toBe('/ @ 375px\n  no layout offenders');
    expect(Cy.logs[0].name).toBe('checkLayout');
    expect(Cy.logs[0].message).toBe('ok');
  } finally {
    delete global.cy;
  }
});

// Just enough of a window for scrollLock on an empty, scrollable page.
function emptyWindow() {
  const style = {
    overflowX: 'visible', overflowY: 'visible', position: 'static', display: 'block', direction: 'ltr',
    visibility: 'visible', opacity: '1', clip: 'auto', clipPath: 'none',
  };
  const el = (tag) => ({
    nodeType: 1,
    tagName: tag,
    clientWidth: 375,
    clientHeight: 667,
    scrollHeight: 667,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 375, bottom: 667, width: 375, height: 667 }),
    querySelectorAll: () => [],
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
  });
  const html = el('HTML');
  const body = el('BODY');
  return {
    document: { documentElement: html, body, querySelectorAll: () => [] },
    getComputedStyle: () => style,
    scrollX: 0,
    scrollY: 0,
    scrollTo: () => {},
    innerWidth: 375,
    innerHeight: 667,
    location: { pathname: '/', search: '' },
  };
}
