'use strict';

/**
 * Browser-side core of layout-guards.
 *
 * `runLayoutGuards` is self-contained on purpose: it uses nothing from the
 * enclosing module, so Playwright can serialise it into the page with
 * `page.evaluate(runLayoutGuards, options)`, and Cypress can call it directly
 * with the application window as the second argument.
 *
 * Coordinates in the returned boxes are document coordinates: the page is
 * scrolled to the top left before each check and restored afterwards.
 */
function runLayoutGuards(options, win) {
  const w = win || window;
  const doc = w.document;
  const opts = options || {};
  const html = doc.documentElement;
  const body = doc.body || html;

  const ORDER = ['unreachableOverflow', 'clippedContent', 'scrollLock', 'fixedOverlap', 'tapTargets'];
  const tol = typeof opts.tolerance === 'number' ? opts.tolerance : 1;
  const minTap = (function () {
    const m = opts.minTapSize == null ? 44 : opts.minTapSize;
    if (typeof m === 'number') return { width: m, height: m };
    return { width: m.width, height: m.height };
  })();
  const allowEllipsisWithTitle = opts.allowEllipsisWithTitle !== false;
  const exclude = [].concat(opts.exclude || []).filter(Boolean).join(', ');
  const root = typeof opts.root === 'string' ? doc.querySelector(opts.root) : opts.root || body;
  if (!root) throw new Error('layout-guards: root not found: ' + opts.root);

  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, ' +
    '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], ' +
    '[role="tab"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])';
  const SKIP_TAGS = /^(SCRIPT|STYLE|LINK|META|TITLE|HEAD|NOSCRIPT|TEMPLATE|BR|WBR|SOURCE|TRACK|PARAM|BASE)$/;
  const REPLACED = /^(IMG|SVG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED|PICTURE|INPUT|SELECT|TEXTAREA|BUTTON|METER|PROGRESS)$/;

  // ---------------------------------------------------------------- helpers

  const styles = new Map();
  function style(el) {
    let s = styles.get(el);
    if (!s) {
      s = w.getComputedStyle(el);
      styles.set(el, s);
    }
    return s;
  }

  function esc(v) {
    if (w.CSS && typeof w.CSS.escape === 'function') return w.CSS.escape(v);
    return String(v).replace(/([^\w-])/g, '\\$1');
  }

  function norm(t) {
    return String(t || '').replace(/\s+/g, ' ').trim();
  }

  function clip(t, n) {
    t = norm(t);
    return t.length > n ? t.slice(0, n - 3) + '...' : t;
  }

  function isElement(n) {
    return !!n && n.nodeType === 1;
  }

  function shortName(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) return tag + '#' + el.id;
    const cls = Array.from(el.classList || [])
      .filter((c) => c.length <= 40)
      .slice(0, 2)
      .map((c) => '.' + esc(c))
      .join('');
    return tag + cls;
  }

  function selectorPath(el) {
    const parts = [];
    for (let n = el; isElement(n); n = n.parentElement) {
      if (n === html) {
        parts.unshift('html');
        break;
      }
      if (n.id) {
        let unique = false;
        try {
          unique = doc.querySelectorAll('#' + esc(n.id)).length === 1;
        } catch (e) {
          unique = false;
        }
        if (unique) {
          parts.unshift('#' + esc(n.id));
          break;
        }
      }
      let part = shortName(n).replace(/#.*$/, '');
      const parent = n.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === n.tagName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
      }
      parts.unshift(part);
      if (n === body) break;
    }
    return parts.join(' > ');
  }

  function accessibleText(el) {
    const aria = el.getAttribute('aria-label');
    if (aria && norm(aria)) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by
        .split(/\s+/)
        .map((id) => doc.getElementById(id))
        .filter(Boolean)
        .map((n) => n.textContent)
        .join(' ');
      if (norm(t)) return t;
    }
    const own = el.innerText != null ? el.innerText : el.textContent;
    if (norm(own)) return own;
    return el.getAttribute('title') || el.getAttribute('alt') || el.value || el.getAttribute('placeholder') || '';
  }

  function isInteractive(el) {
    try {
      return el.matches(INTERACTIVE);
    } catch (e) {
      return false;
    }
  }

  function labelOf(el, withText) {
    const t = clip(accessibleText(el), 40);
    if (isInteractive(el) && t) return el.tagName.toLowerCase() + ' "' + t + '"';
    if (withText && t) return shortName(el) + ' "' + t + '"';
    return shortName(el);
  }

  function boxOf(r, dx, dy) {
    return {
      x: Math.round(r.left + (dx || 0)),
      y: Math.round(r.top + (dy || 0)),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  }

  function isExcluded(el) {
    if (!exclude) return false;
    return !!el.closest(exclude);
  }

  function isSrOnly(el, s) {
    if ((s.position === 'absolute' || s.position === 'fixed') && s.clip && s.clip !== 'auto') return true;
    const cp = s.clipPath || '';
    if (/inset\(\s*(50|100)%/.test(cp) || /circle\(\s*0(px)?\b/.test(cp)) return true;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1 && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) return true;
    return false;
  }

  // Why an element is intentionally invisible, from itself and its ancestors
  // ('' when it is not).
  const hiddenCache = new Map();
  function hiddenBy(el) {
    if (!isElement(el)) return '';
    if (hiddenCache.has(el)) return hiddenCache.get(el);
    let r = '';
    if (el.getAttribute('aria-hidden') === 'true') r = 'aria-hidden';
    else if (el.hasAttribute('inert')) r = 'inert';
    else {
      const s = style(el);
      if (s.display === 'none') r = 'display:none';
      else if (parseFloat(s.opacity) === 0) r = 'opacity:0';
      else if (isSrOnly(el, s)) r = 'visually-hidden';
    }
    if (!r && el.parentElement) r = hiddenBy(el.parentElement);
    hiddenCache.set(el, r);
    return r;
  }

  // The rect of a visible element, or null.
  function visibleRect(el) {
    if (hiddenBy(el)) return null;
    if (style(el).visibility !== 'visible') return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return r;
  }

  const elements = [root].concat(Array.from(root.querySelectorAll('*'))).filter(function (el) {
    if (SKIP_TAGS.test(el.tagName)) return false;
    if (el.ownerSVGElement) return false;
    if (el === html) return false;
    return !isExcluded(el);
  });

  function each(fn) {
    for (const el of elements) {
      const r = visibleRect(el);
      if (r) fn(el, r);
    }
  }

  function kind(v) {
    if (v === 'hidden' || v === 'clip') return 'clip';
    if (v === 'auto' || v === 'scroll' || v === 'overlay') return 'scroll';
    return null;
  }

  // The viewport takes its overflow from html, or from body when html's is visible.
  const hs = style(html);
  const bodyPropagates = body !== html && hs.overflowX === 'visible' && hs.overflowY === 'visible';
  const vpSource = bodyPropagates ? body : html;
  const vpStyle = style(vpSource);
  const vpX = kind(vpStyle.overflowX) === 'clip' ? 'clip' : 'scroll';
  const vpY = kind(vpStyle.overflowY) === 'clip' ? 'clip' : 'scroll';
  const rootRtl = style(body).direction === 'rtl';

  function transformish(s) {
    return (
      (s.transform && s.transform !== 'none') ||
      (s.perspective && s.perspective !== 'none') ||
      (s.filter && s.filter !== 'none') ||
      (s.backdropFilter && s.backdropFilter !== 'none') ||
      /paint|layout|strict|content/.test(s.contain || '') ||
      /transform|perspective|filter/.test(s.willChange || '') ||
      (s.containerType && s.containerType !== 'normal')
    );
  }

  function posMode(el) {
    const p = style(el).position;
    return p === 'fixed' ? 'fixed' : p === 'absolute' ? 'absolute' : 'normal';
  }

  function clipKind(el) {
    const s = style(el);
    if (s.display === 'inline' || s.display === 'contents') return null;
    let x = kind(s.overflowX);
    let y = kind(s.overflowY);
    if (/paint|strict|content/.test(s.contain || '')) {
      x = x || 'clip';
      y = y || 'clip';
    }
    if (!x && !y) return null;
    return { el: el, x: x, y: y };
  }

  // The ancestors whose overflow applies to `el` (nearest first), following
  // containing blocks so absolutely and fixed positioned boxes escape the
  // ancestors that do not contain them. `fixed` is true when the chain ends at
  // the viewport through a fixed box, which does not scroll with the page.
  function clipChain(el, includeSelf) {
    const chain = [];
    if (includeSelf) {
      const own = clipKind(el);
      if (own) chain.push(own);
    }
    let mode = posMode(el);
    for (let a = el.parentElement; a && a !== html; a = a.parentElement) {
      const s = style(a);
      const contains =
        mode === 'normal' ||
        (mode === 'absolute' && (s.position !== 'static' || transformish(s))) ||
        (mode === 'fixed' && transformish(s));
      if (!contains) continue;
      if (!(a === body && bodyPropagates)) {
        const k = clipKind(a);
        if (k) chain.push(k);
      }
      mode = posMode(a);
    }
    return { chain: chain, fixed: mode === 'fixed' };
  }

  // The padding box of a clipping ancestor, in viewport coordinates.
  function clipRect(el) {
    const r = el.getBoundingClientRect();
    const left = r.left + el.clientLeft;
    const top = r.top + el.clientTop;
    return { left: left, top: top, right: left + el.clientWidth, bottom: top + el.clientHeight };
  }

  // The side a scroll container scrolls from: content beyond it is out of reach.
  function startSide(el, axis) {
    const s = style(el);
    const flex = /flex/.test(s.display);
    if (axis === 'x') {
      let rtl = s.direction === 'rtl';
      if (flex && s.flexDirection === 'row-reverse') rtl = !rtl;
      return rtl ? 'right' : 'left';
    }
    return flex && s.flexDirection === 'column-reverse' ? 'bottom' : 'top';
  }

  function overflowNote(el, axis) {
    const s = style(el);
    const v = axis === 'x' ? s.overflowX : axis === 'y' ? s.overflowY : s.overflow;
    return 'overflow' + (axis ? '-' + axis : '') + ':' + v;
  }

  function culpritOf(el, reason) {
    return el ? { selector: selectorPath(el), label: shortName(el), reason: reason } : null;
  }

  function offender(check, el, r, extra) {
    return {
      check: check,
      selector: selectorPath(el),
      label: extra.label || labelOf(el, false),
      box: boxOf(r, extra.dx, extra.dy),
      culprit: extra.culprit || null,
      px: Math.max(0, Math.round(extra.px || 0)),
      side: extra.side || null,
      message: extra.message,
    };
  }

  function insideAny(el, set) {
    for (let n = el.parentElement; n; n = n.parentElement) if (set.has(n)) return true;
    return false;
  }

  function intersects(a, b) {
    return a.left < b.right - tol && a.right > b.left + tol && a.top < b.bottom - tol && a.bottom > b.top + tol;
  }

  // True for a box nobody can see: entirely left or right of the viewport, or
  // entirely outside an overflow:hidden/clip ancestor (a closed menu, an
  // off-screen slide). Stops at a scroll container on each axis.
  function parkedOutOfSight(el, r) {
    if (r.right <= 0 || r.left >= vw) return true;
    let doneX = false;
    let doneY = false;
    for (const entry of clipChain(el, false).chain) {
      const c = clipRect(entry.el);
      if (!doneX && entry.x === 'clip' && (r.right <= c.left || r.left >= c.right)) return true;
      if (!doneY && entry.y === 'clip' && (r.bottom <= c.top || r.top >= c.bottom)) return true;
      if (entry.x === 'scroll') doneX = true;
      if (entry.y === 'scroll') doneY = true;
      if (doneX && doneY) break;
    }
    return false;
  }

  const MODAL ='[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]';
  function openModal() {
    const list = doc.querySelectorAll(MODAL);
    for (const m of list) if (visibleRect(m)) return m;
    return null;
  }

  function isDisabled(el) {
    return el.disabled === true || el.getAttribute('aria-disabled') === 'true';
  }

  // documentElement.client* is the viewport in standards mode; in quirks mode it
  // is the html box, so cap it with the window size.
  const vw = Math.min(html.clientWidth, w.innerWidth);
  const vh = Math.min(html.clientHeight, w.innerHeight);
  const startX = w.scrollX;
  const startY = w.scrollY;
  function scrollTo(x, y) {
    try {
      w.scrollTo({ left: x, top: y, behavior: 'instant' });
    } catch (e) {
      w.scrollTo(x, y);
    }
  }

  const checks = {};

  // >>> check: unreachableOverflow
  // A visible box that sticks out of the viewport, or out of the scrollable
  // area of its scroll container, on a side nobody can scroll to. A box that is
  // entirely outside is treated as parked off screen on purpose.
  checks.unreachableOverflow = function () {
    const out = [];
    const reported = new Set();
    each(function (el, r) {
      if (insideAny(el, reported)) return;
      const cc = clipChain(el, false);
      let scroller = null;
      for (const entry of cc.chain) {
        if (entry.x) {
          scroller = entry;
          break;
        }
      }
      let hit = null;
      if (scroller) {
        // Clipped by overflow:hidden: that is clippedContent's job.
        if (scroller.x !== 'scroll') return;
        const box = scroller.el;
        const c = clipRect(box);
        const side = startSide(box, 'x');
        const name = shortName(box);
        if (side === 'left') {
          const origin = c.left - box.scrollLeft;
          if (r.right <= origin + tol) return;
          const amt = origin - r.left;
          if (amt > tol)
            hit = {
              side: 'left',
              px: amt,
              culprit: culpritOf(box, overflowNote(box, 'x')),
              message: 'starts ' + Math.round(amt) + 'px before the left edge of ' + name + ' (' + overflowNote(box, 'x') + '), which cannot scroll that way',
            };
        } else {
          const origin = c.right - box.scrollLeft;
          if (r.left >= origin - tol) return;
          const amt = r.right - origin;
          if (amt > tol)
            hit = {
              side: 'right',
              px: amt,
              culprit: culpritOf(box, overflowNote(box, 'x')),
              message: 'ends ' + Math.round(amt) + 'px past the right edge of ' + name + ' (' + overflowNote(box, 'x') + '), which cannot scroll that way',
            };
        }
      } else {
        if (r.right <= tol || r.left >= vw - tol) return;
        const leftAmt = -r.left;
        const rightAmt = r.right - vw;
        const start = rootRtl ? 'right' : 'left';
        const end = rootRtl ? 'left' : 'right';
        const startAmt = rootRtl ? rightAmt : leftAmt;
        const endAmt = rootRtl ? leftAmt : rightAmt;
        if (startAmt > tol) {
          hit = {
            side: start,
            px: startAmt,
            culprit: null,
            message: 'extends ' + Math.round(startAmt) + 'px past the ' + start + ' edge of the viewport, where the page cannot scroll',
          };
        } else if (endAmt > tol && cc.fixed) {
          hit = {
            side: end,
            px: endAmt,
            culprit: null,
            message: 'extends ' + Math.round(endAmt) + 'px past the ' + end + ' edge of the viewport inside a position:fixed box, which does not scroll',
          };
        } else if (endAmt > tol && vpX === 'clip') {
          hit = {
            side: end,
            px: endAmt,
            culprit: culpritOf(vpSource, overflowNote(vpSource, 'x')),
            message:
              'extends ' + Math.round(endAmt) + 'px past the ' + end + ' edge of the viewport, cut by ' +
              shortName(vpSource) + ' (' + overflowNote(vpSource, 'x') + '), no scroll path',
          };
        }
      }
      if (hit) {
        reported.add(el);
        out.push(offender('unreachableOverflow', el, r, hit));
      }
    });
    return out;
  };
  // <<< check: unreachableOverflow



  const names = opts.checks ? [].concat(opts.checks) : ORDER.filter((n) => checks[n]);
  for (const n of names) {
    if (!checks[n]) throw new Error('layout-guards: unknown check "' + n + '". Known: ' + Object.keys(checks).join(', '));
  }

  const result = {};
  try {
    for (const n of ORDER) {
      if (names.indexOf(n) === -1) continue;
      scrollTo(0, 0);
      result[n] = checks[n]();
    }
  } finally {
    scrollTo(startX, startY);
  }
  return result;
}

module.exports = { runLayoutGuards };
