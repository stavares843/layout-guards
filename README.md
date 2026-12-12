# layout-guards

[![npm](https://img.shields.io/npm/v/layout-guards)](https://www.npmjs.com/package/layout-guards)

In-page layout checks for Playwright and Cypress that catch broken mobile and
responsive layouts which the usual `scrollWidth <= innerWidth` check misses.

![Terminal animation of layout-guards running](https://raw.githubusercontent.com/stavares843/layout-guards/main/docs/layout-guards.gif)

One browser-side module does the work; the Playwright and Cypress adapters only
inject it and format the result. Each check returns a list of offenders with a
CSS selector path, a short label, the bounding box, the ancestor responsible
(if any) and how many pixels are cut, covered or out of reach.

```
/settings @ 375px
  ✗ clippedContent  table.billing-history  cut 212px on the right by div.card (overflow:hidden), no scroll path
  ✗ fixedOverlap    button "Save"  covered 38px by nav.bottom-bar (position:fixed) even when scrolled into view (6 of 9 points)
```

## Why the scrollWidth check is not enough

The common responsive check is:

```js
expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
```

It answers one question: does the page scroll sideways? A layout can be broken
on a phone and still pass it. Five common cases, one per check:

1. **Content pushed off the left or top edge** (`unreachableOverflow`). A
   negative margin or `transform: translateX(-30%)` moves part of a box past
   the left edge, or a flex-centred column taller than the screen pushes its
   top above the page. The document never scrolls to negative positions, so `scrollWidth` does
   not grow and the text there is gone. The same goes for content past the right
   edge once `body { overflow-x: hidden }` has been added to "fix" the
   horizontal scroll: the page no longer scrolls sideways, and the content is
   still cut.
2. **Content cut by `overflow: hidden`** (`clippedContent`). A wide table in a
   card with `overflow: hidden` loses its last columns. The card fits the
   viewport, so the page does not scroll sideways. A title cut by an ellipsis
   with no `title` to read it in full is the text version of the same bug.
3. **A stuck scroll lock** (`scrollLock`). A modal sets `overflow: hidden` on
   `body` and the close handler forgets to remove it. The page has no
   horizontal overflow at all; it just cannot scroll down any more.
4. **A fixed bar covering the last button** (`fixedOverlap`). A bottom
   navigation bar or cookie banner sits on top of the Save button, even with
   the page scrolled to its end. Nothing overflows.
5. **Tap targets too small for a finger** (`tapTargets`). Three 24px icon
   buttons in a row fit any viewport and are still hard to hit on a phone.

layout-guards is a complement to the scrollWidth check, not a replacement:
content past the right edge that the document can scroll to is reachable, so
`unreachableOverflow` does not report it. Keep the one-line check if you also
want "no horizontal scroll at all".

## Install

```sh
npm install --save-dev layout-guards
```


`@playwright/test` and `cypress` are optional peer dependencies: install the
one you use. Node 20 or later.

## Playwright

```js
import { test } from '@playwright/test';
import { expectLayoutGuards, checkLayout } from 'layout-guards/playwright';

test('settings fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/settings');
  await expectLayoutGuards(page); // throws with the report on any offender
});

test('only the cut content, ignoring the chat widget', async ({ page }) => {
  await page.goto('/settings');
  const res = await checkLayout(page, { checks: ['clippedContent'], exclude: '#chat-widget' });
  // res.ok, res.count, res.results, res.report, res.path, res.width, res.height
});
```

The error thrown by `expectLayoutGuards` carries the report in its message and
the full result in `err.layout`.

### Routes x widths

`layoutMatrix` generates one test per route and viewport width (320, 375, 414
and 768 by default):

```js
// layout.spec.js
import { test } from '@playwright/test';
import { layoutMatrix } from 'layout-guards/playwright';

layoutMatrix({
  test, // pass your own when it is extended with fixtures (a logged-in page, for one)
  routes: ['/', '/pricing', { path: '/settings', options: { exclude: '.map' } }],
  viewports: [320, 375, 414, 768], // or { width, height }
  options: { minTapSize: 44 },
  beforeCheck: async (page) => {
    await page.getByRole('button', { name: 'Accept cookies' }).click();
  },
});
```

Tests are named `"/settings @ 375px"` inside a `layout` describe block. Heights
default to a phone or tablet that has that width (568, 667, 896, 1024).

## Cypress

```js
// cypress/support/e2e.js
import 'layout-guards/cypress';
```

```js
it('settings fits a phone', () => {
  cy.viewport(375, 667);
  cy.visit('/settings');
  cy.checkLayout(); // fails the test with the report on any offender
});

it('reads the result instead of failing', () => {
  cy.visit('/settings');
  cy.checkLayout({ failOnOffenders: false }).then((res) => {
    expect(res.results.tapTargets).to.have.length(0);
  });
});
```

`cy.checkLayout` runs against the application window, writes one line to the
command log (the details are in the console props) and yields the same shape as
`checkLayout` in Playwright. For TypeScript, the import also adds the command
to `Cypress.Chainable`.

## Other runners

The core is a single self-contained function. It runs anywhere you can execute
a function in the page:

```js
const { runLayoutGuards, formatReport } = require('layout-guards');

const results = await page.evaluate(runLayoutGuards, { checks: ['scrollLock'] });
console.log(formatReport(results, { path: '/settings', width: 375 }));
```

`runLayoutGuards(options, win)` takes the window as an optional second argument,
which is how the Cypress adapter points it at the application frame.

## Report format

One header per page, `<path> @ <width>px`, then one line per offender:

```
  ✗ <check>  <label>  <message>
```

The label is `tag "accessible name"` for controls (`button "Save"`) and
`tag.class` otherwise (`table.billing-history`). Pass `verbose: true` to add the
selector path of each offender on the line below it.

Each offender in `results` looks like this:

```js
{
  check: 'clippedContent',
  selector: 'body > main > div.card > table.billing-history', // CSS selector path
  label: 'table.billing-history',
  box: { x: 32, y: 120, width: 520, height: 140 },          // document coordinates
  culprit: { selector: 'body > main > div.card', label: 'div.card', reason: 'overflow:hidden' },
  px: 212,          // px cut, covered, out of reach, or missing from the tap size
  side: 'right',    // 'left' | 'right' | 'top' | 'bottom' | null
  message: 'cut 212px on the right by div.card (overflow:hidden), no scroll path',
}
```

## Options

| Option | Default | |
| --- | --- | --- |
| `checks` | all five | Which checks to run: `unreachableOverflow`, `clippedContent`, `scrollLock`, `fixedOverlap`, `tapTargets`. An unknown name or an empty list throws. |
| `exclude` | none | A selector or a list. Matching elements and their descendants are skipped; an excluded fixed element no longer counts as covering anything. |
| `minTapSize` | `44` | Minimum tap target size in CSS px: a number, or `{ width, height }`. |
| `allowEllipsisWithTitle` | `true` | Accept ellipsis or line-clamp text when a `title` or `aria-label` on the element (or an ancestor) carries the full text. |
| `root` | `body` | Only check elements inside this root. A selector; Cypress also accepts an element. `scrollLock` always looks at the whole document. |
| `tolerance` | `1` | Sub-pixel slack before something counts as out of bounds. |
| `touch` | `'auto'` | When `tapTargets` runs. `'auto'`: a coarse pointer, a touch screen, or a viewport up to 768px wide. `true` or `false` to force it. |
| `tapSpacing` | `true` | Apply the WCAG 2.5.8 spacing exception to small targets. |
| `verbose` | `false` | Adapters only: add selector paths to the report. |
| `failOnOffenders` | `true` | Cypress only: set `false` to read the result instead of failing. |

## What each check reports, and what it skips

Every check ignores elements that are hidden on purpose: `display: none`,
`visibility: hidden`, `opacity: 0`, `aria-hidden="true"`, `inert`, collapsed
content (inside a `content-visibility: hidden` box, `hidden="until-found"`, or
a closed `<details>` other than its summary), and the visually-hidden patterns (`clip: rect(...)` on a positioned element,
`clip-path: inset(50%)`, a 1x1px box with overflow hidden).

A box that is entirely out of sight, wholly outside its clipping ancestor or
wholly past an edge of the viewport that the page cannot scroll to, is
reported: nothing on the page brings it back. It is left alone when something
says it was parked there on purpose:

- it is 1000px or more past the edge (a skip link at `left: -9999px`);
- the clipping box is collapsed to zero on that axis (a closed menu or
  accordion at `height: 0`);
- it, or an ancestor inside the clip, is positioned `absolute` or `fixed` (a
  skip link at `top: -40px`, a parked tooltip or dropdown, a drawer at
  `right: -300px`);
- it, or an ancestor inside the clip, has a `transform` or `translate` (an
  off-canvas drawer, a slider track moved by a transform);
- `text-indent` is set on it, on the clip or in between (image replacement);
- a scroll container is the nearest box on that axis: content entirely before
  its start is not reported, and content past its end can be scrolled to.

Of the boxes that remain, controls and boxes that paint something (text,
media, a background, a border or a shadow) are reported, and empty boxes are
not. `tapTargets` never measures a target that is entirely out of sight,
parked or not.

**unreachableOverflow.** A box that sticks out past an edge of the viewport,
or past the start of its scroll container, where nothing can scroll to it. Both
axes are checked. On the viewport:

- the left and top edges are out of reach, because a document never scrolls to
  negative positions (in a right-to-left document, the right edge instead of
  the left);
- the right edge is out of reach when `overflow-x: hidden` or `clip` on `html`
  or `body` stops the page scrolling sideways;
- every edge is out of reach for content of a `position: fixed` box, which
  does not scroll with the page;
- content below the viewport of a page that cannot scroll down is reported by
  `scrollLock`, not here.

Inside a scroll container, content before the side it scrolls from is out of
reach and content past the other end is reachable. That side is the left and
the top, the right for `direction: rtl` or `flex-direction: row-reverse`, and
the bottom for `flex-direction: column-reverse`. So a horizontal scroll
carousel passes, and a flex-centred modal whose panel is taller than the screen
fails, because its top cannot be scrolled to. Absolutely and fixed positioned
boxes are matched to their real containing block, so a dropdown that escapes a
clipping parent is judged where it actually is. Only the outermost offending
box is reported, not each of its descendants, and `body` itself is never
reported (its box moves with a collapsed child margin): the child is.

**clippedContent.** A box, or the text of an element, cut by an ancestor with
`overflow: hidden` or `clip`, `contain: paint` (or `strict`, `content`), or
`clip-path: inset(...)`, with no scroll container in between. An
`overflow: clip` axis is widened by its `overflow-clip-margin`. The culprit's
reason names the property that clips: `overflow:hidden`, `contain:paint`,
`clip-path:inset(...)`. Text that runs past its own box (`white-space: nowrap`, a long word)
counts. A box cut on a side where it paints nothing (no background, border,
text or media in the cut strip) is not reported, so negative-margin gutter rows
inside a clipping container pass. Ellipsis and line-clamp text pass when a
`title` or `aria-label` carries the full text, unless `allowEllipsisWithTitle`
is `false`.

**scrollLock.** The document cannot scroll (`overflow: hidden` or `clip` on the
viewport through `html` or `body`, or `position: fixed` on `body`) while
content extends below the viewport, and no modal dialog is open. Only a modal
excuses the lock: a visible `[aria-modal="true"]`, or a `<dialog>` opened with
`showModal()`. A cookie banner with `role="dialog"`, or a dialog opened with
`show()`, is not modal and does not. When `html` clips and `body` is itself a
scroll container no taller than the viewport (an app shell), `body` is the
scroller and that is not a lock.

**fixedOverlap.** Each control (`a[href]`, `button`, `input`, `select`,
`textarea`, `summary`, `[role=button]`, other widget roles, and `[tabindex]`
other than `-1`) is scrolled to the centre of the viewport, as far as the page
allows, and probed with `elementFromPoint` at a 3x3 grid of points inset from
its edges. If a fixed or sticky element that does not contain the control is
on top at any of them, it is reported with the overlap in pixels and, in
`covered`, the share of the points that are covered (0 to 1). For the last control on a page, "as far as the page allows"
is the page scrolled to its end. A fixed overlay with `pointer-events: none`
lets taps through and is not reported. A control too tall to sit clear of the
bars at once (a tab panel with `tabindex="0"`, say) is checked by its ends
instead: each end is scrolled as far out from under the bars as the page
allows, and the control is reported only when one end stays covered, with
`side` set to `top` or `bottom` and `covered` 1. While a modal dialog is open only the
controls inside it are probed. The check scrolls the page, and any container on
the way, overflow: hidden ones included, and puts every scroll position back
afterwards.

**tapTargets.** Controls smaller than `minTapSize` on a touch or narrow
viewport. Exempt: a link that sits inline in a sentence, a small target with no
other target inside a circle of the minimum diameter around its centre (the
WCAG 2.5.8 spacing exception), a small target inside a larger one, and disabled
controls. A checkbox or radio is measured together with its label.

## Limits

- It does not judge aesthetics. A layout can pass every check and still look
  wrong; that is what visual review and screenshot diffs are for.
- Of `clip-path`, only `inset()` is modelled, without its rounded corners.
  Other shapes (`polygon()`, `circle()` other than the visually-hidden
  `circle(0)`, `ellipse()`, `path()`, `url()`) and masks (`mask-image`,
  `-webkit-mask`) can hide content that is not reported.
- It does not detect text overlapping other text, or boxes overlapping each
  other outside the fixed and sticky case.
- It does not check colour contrast or other accessibility rules. Use
  [axe-core](https://github.com/dequelabs/axe-core) for those.
- It measures the page as it is when called. Run it after the page has settled
  (data loaded, fonts in, animations finished), and again after opening menus
  or dialogs if those states matter.
- Content inside iframes and shadow roots is not checked.
- Reachability assumes horizontal writing modes. Right-to-left documents and
  containers, and `row-reverse` and `column-reverse` scroll containers, are
  handled; vertical writing modes are not.
- An absolutely or fixed positioned box that ends up entirely outside its
  clip, such as a dropdown opened wholly below a short `overflow: hidden`
  card, is taken as parked and not reported. Partly cut, it is reported.

### Known false positives

- **Hand-rolled hiding.** A box moved entirely out of sight on purpose by
  something other than the signals above (a small negative margin, a slider
  track moved by `margin-left` or by `left` on a relatively positioned track)
  is reported. Use `exclude`, or move it with a transform.
- **Intentional crops.** A hero image cropped by `overflow: hidden`, a logo
  marquee or ticker, or a transform-based slider whose current slide is partly
  visible is reported by `clippedContent`. Use `exclude` for these.
- **Invisible hit areas.** A small icon with a larger hit area from padding on
  a wrapper is measured by its own box; one enlarged with a `::before`
  pseudo-element cannot be seen from the DOM and is reported by `tapTargets`.
- **44px is strict.** Most sites have 16 to 32px tall navigation and footer
  links. 44x44 is the WCAG 2.5.5 (AAA) size and common platform guidance; the
  WCAG 2.2 AA minimum is 24x24. Set `minTapSize: 24` if that is your bar.
- **The touch heuristic.** `touch: 'auto'` treats any viewport up to 768px wide
  as touch. A narrow desktop window is checked as a phone.

## How it compares

- **Lighthouse content-width.** Lighthouse's `content-width` audit compares the
  width of the page content with the viewport. It is the same page-level signal
  as the scrollWidth check, and it shares that check's blind spots above.
- **axe-core `target-size`.** axe checks the WCAG 2.2 AA minimum of 24x24 CSS
  px, with the spacing exception. layout-guards defaults to 44, runs only on
  touch or narrow viewports by default, and lets you set the size; use axe for
  the AA rule as part of an accessibility run, and this for a stricter mobile
  bar.
- **Visual diff tools** (Playwright `toHaveScreenshot`, Percy, Chromatic and
  similar). They catch any visible change, including the aesthetic ones these
  checks cannot judge, but need baselines per viewport and a person to review
  each diff, and they show what changed rather than which element and which CSS
  rule caused it. The two work well together.
- **@nxgt/playwright.** A larger Playwright toolkit (shared config, page
  objects, fixtures, network mocking, axe, and more) that includes
  `expectNoHorizontalScroll`, `expectNoTextOverflow` (labels running past
  their box, ellipsis text with nothing to read it in full) and
  `expectTapTargets` (44x44 by default, with a probe for invisible hit areas).
  If you already use it, it covers the text overflow and tap target cases.
  layout-guards is a single-purpose package with no other dependencies, runs in
  Cypress as well as Playwright, and adds checks for non-text content cut by
  `overflow: hidden`, content past the left edge, stuck scroll locks and fixed
  bars covering controls.

## Development

```sh
npm install
npx playwright install chromium webkit
npm run build          # compile src/ to dist/
npm test               # build, then Playwright: fixtures in Chromium, and in WebKit when installed
npm run test:cypress   # build, then the Cypress smoke test against the same fixtures
npm run site           # serve the fixture pages on http://127.0.0.1:4317
```

The source is TypeScript in `src/`. `tsc` compiles it to `dist/`, with the
`.d.ts` and `.d.mts` declarations, and the tests run against `dist/`.
`runLayoutGuards` is serialised into the page, so `src/core.ts` must not
reference anything outside that function, and the build targets ES2022 so no
helpers are injected.

`test/types.spec.ts` type-checks an ESM and a CommonJS consumer of every entry
point under `module` `node16` and `nodenext`, using the `typescript` dev
dependency (or the `tsc` that `LAYOUT_GUARDS_TSC` points to).

The fixtures in `test/site/pages` come in pairs: each `*-broken.html` must fail
with the expected check and offender, and its `*-fixed.html` twin must pass all
five checks, at 320 and 375px wide. They are not part of the published package.

## Related tools

- [cookie-consent-check](https://github.com/stavares843/cookie-consent-check): prove nothing tracks before consent is given
- [playwright-cross-tab](https://github.com/stavares843/playwright-cross-tab): act in one tab, check the other tabs update
- [playwright-fake-media](https://github.com/stavares843/playwright-fake-media): give the browser a fake camera and microphone fed from a video file
- [stale-skips](https://github.com/stavares843/stale-skips): find skipped tests whose blocking issue is already resolved

## License

MIT
