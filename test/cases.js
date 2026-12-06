'use strict';

// Every broken fixture, the checks it must fail, and an offender each must
// report. Every `fixed` twin must pass all five checks.
const CASES = [
  {
    name: 'wide-table',
    fails: { clippedContent: [{ label: 'table.billing-history', culprit: 'div.card', side: 'right' }] },
  },
  {
    name: 'negative-margin',
    fails: { unreachableOverflow: [{ label: 'div.hero', culprit: null, side: 'left', px: 32 }] },
  },
  {
    name: 'translatex',
    fails: { unreachableOverflow: [{ label: 'div.promo', culprit: 'body', side: 'right' }] },
  },
  {
    name: 'scroll-lock',
    fails: { scrollLock: [{ label: 'document', culprit: 'body.modal-open', side: 'bottom' }] },
  },
  {
    name: 'bottom-bar',
    fails: { fixedOverlap: [{ label: 'button "Save"', culprit: 'nav.bottom-bar', px: 44 }] },
  },
  {
    name: 'tiny-icons',
    fails: {
      tapTargets: [{ label: 'button "Bold"' }, { label: 'button "Italic"' }, { label: 'button "Underline"' }],
    },
  },
  {
    name: 'inline-links',
    fails: { tapTargets: [{ label: 'a "Terms"' }, { label: 'a "Privacy"' }, { label: 'a "Cookies"' }] },
  },
  {
    name: 'sr-only',
    fails: { unreachableOverflow: [{ label: 'span.hidden-label', side: 'left', px: 44 }] },
  },
  {
    name: 'carousel',
    // Slide two is cut; slide three is entirely hidden, with nothing to bring it in.
    fails: {
      clippedContent: [
        { label: 'div.slide', message: /^cut \d+px on the right by div\.slider/, culprit: 'div.slider', side: 'right' },
        { label: 'div.slide', message: /^entirely past the right edge of div\.slider/, culprit: 'div.slider', side: 'right' },
      ],
    },
  },
  {
    name: 'ellipsis',
    fails: {
      clippedContent: [
        { label: /^p\.name "Quarterly/, culprit: 'p.name', side: 'right' },
        { label: /^p\.summary "The review/, culprit: 'p.summary', side: 'bottom' },
      ],
    },
  },
  {
    // A short card hides its whole call to action.
    name: 'card-button',
    fails: {
      clippedContent: [
        { label: 'a "Buy now"', culprit: 'div.card.product', side: 'bottom', message: /^entirely past the bottom edge of div\.card\.product \(overflow:hidden\)/ },
      ],
    },
  },
  {
    // The second column, with the checkout button, sits wholly past the right
    // edge, and body { overflow-x: hidden } removes the way to it.
    name: 'two-column',
    fails: {
      unreachableOverflow: [
        { label: 'div.col.summary', culprit: 'body', side: 'right', message: /^is entirely past the right edge of the viewport, cut by body/ },
      ],
    },
  },
];

// Pages with no broken twin that must pass as they are.
const PASSING = ['modal-open'];

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
];

module.exports = { CASES, PASSING, VIEWPORTS };
