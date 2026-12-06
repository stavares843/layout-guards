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

  // Tag plus escaped classes. Built from the parts, never by editing a
  // shortName: a class such as bg-[#fff] carries characters that only
  // CSS.escape gets right.
  function classPart(el) {
    return (
      el.tagName.toLowerCase() +
      Array.from(el.classList || [])
        .filter((c) => c.length <= 40)
        .slice(0, 2)
        .map((c) => '.' + esc(c))
        .join('')
    );
  }

  const uniqueIds = new Map();
  function hasUniqueId(n) {
    if (!n.id) return false;
    if (uniqueIds.has(n.id)) return uniqueIds.get(n.id);
    let unique = false;
    try {
      unique = doc.querySelectorAll('#' + esc(n.id)).length === 1;
    } catch (e) {
      unique = false;
    }
    uniqueIds.set(n.id, unique);
    return unique;
  }

  // :nth-of-type index of each child, computed once per parent.
  const nthCache = new Map();
  function nthOfType(n) {
    const parent = n.parentElement;
    if (!parent) return 0;
    let m = nthCache.get(parent);
    if (!m) {
      m = new Map();
      const counts = {};
      for (const c of parent.children) {
        counts[c.tagName] = (counts[c.tagName] || 0) + 1;
        m.set(c, counts[c.tagName]);
      }
      m.counts = counts;
      nthCache.set(parent, m);
    }
    return m.counts[n.tagName] > 1 ? m.get(n) : 0;
  }

  function selectorPath(el) {
    const parts = [];
    for (let n = el; isElement(n); n = n.parentElement) {
      if (n === html) {
        parts.unshift('html');
        break;
      }
      if (hasUniqueId(n)) {
        parts.unshift('#' + esc(n.id));
        break;
      }
      let part = classPart(n);
      const nth = nthOfType(n);
      if (nth) part += ':nth-of-type(' + nth + ')';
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

  // Collapsed content keeps a layout box and a rect: the contents of a
  // content-visibility:hidden box (hidden="until-found" is one), and the body
  // of a closed <details>.
  function collapsedBy(el) {
    const p = el.parentElement;
    if (!p) return '';
    if (style(p).contentVisibility === 'hidden') return 'content-visibility:hidden';
    if (p.tagName === 'DETAILS' && !p.open && el !== p.querySelector(':scope > summary')) return 'closed details';
    return '';
  }

  // Whether the engine says the element is rendered. Without display:none or
  // collapsed ancestors this matches the manual checks; it is what catches
  // the cases they do not know about.
  function rendered(el, full) {
    if (typeof el.checkVisibility !== 'function') return true;
    return el.checkVisibility(
      full ? { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false } : { contentVisibilityAuto: false }
    );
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
      else r = collapsedBy(el);
    }
    if (!r && el.parentElement) r = hiddenBy(el.parentElement);
    if (!r && !rendered(el, false)) r = 'not rendered';
    hiddenCache.set(el, r);
    return r;
  }

  // The rect of a visible element, or null.
  function visibleRect(el) {
    if (hiddenBy(el)) return null;
    if (style(el).visibility !== 'visible') return null;
    if (!rendered(el, true)) return null;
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

  // How an element clips its content on each axis ('clip', 'scroll' or null),
  // and why, for the report. contain:paint (and strict, content) clips like
  // overflow:clip on an axis whose overflow is visible.
  function clipKind(el) {
    const s = style(el);
    if (s.display === 'inline' || s.display === 'contents') return null;
    let x = kind(s.overflowX);
    let y = kind(s.overflowY);
    let reason = x || y ? overflowNote(el) : '';
    let marginX = s.overflowX === 'clip';
    let marginY = s.overflowY === 'clip';
    const contain = /paint|strict|content/.exec(s.contain || '');
    if (contain) {
      if (!x) marginX = false;
      if (!y) marginY = false;
      x = x || 'clip';
      y = y || 'clip';
      if (!reason) reason = 'contain:' + contain[0];
    }
    if (!x && !y) return null;
    return { el: el, x: x, y: y, reason: reason, marginX: marginX, marginY: marginY };
  }

  // clip-path: inset() clips the element and everything it paints, like an
  // overflow clip on both axes. Other shapes and masks are not modelled.
  function clipPathKind(el) {
    const cp = style(el).clipPath || '';
    if (!/^inset\(/.test(cp) || /calc|var\(/.test(cp)) return null;
    return { el: el, x: 'clip', y: 'clip', reason: 'clip-path:' + cp, inset: cp };
  }

  function insetRect(el, cp) {
    const r = el.getBoundingClientRect();
    const sx = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1;
    const sy = el.offsetHeight > 0 ? r.height / el.offsetHeight : 1;
    const parts = cp.slice(6, cp.indexOf(')')).split(/\s+round\s+/)[0].trim().split(/\s+/);
    const len = (t, size, scale) => (/%$/.test(t) ? (parseFloat(t) / 100) * size : (parseFloat(t) || 0) * scale);
    const top = parts[0];
    const right = parts[1] || top;
    const bottom = parts[2] || top;
    const left = parts[3] || right;
    return {
      left: r.left + len(left, r.width, sx),
      right: r.right - len(right, r.width, sx),
      top: r.top + len(top, r.height, sy),
      bottom: r.bottom - len(bottom, r.height, sy),
      sx: sx,
      sy: sy,
    };
  }

  // overflow-clip-margin: how far past its box an overflow:clip axis paints.
  function clipMargin(el) {
    const v = style(el).overflowClipMargin;
    if (!v) return null;
    const box = /content-box|border-box/.exec(v);
    const px = parseFloat(v.replace(/[a-z-]+-box/, '')) || 0;
    const s = style(el);
    const out = { left: px, right: px, top: px, bottom: px };
    if (box && box[0] === 'content-box') {
      out.left -= parseFloat(s.paddingLeft) || 0;
      out.right -= parseFloat(s.paddingRight) || 0;
      out.top -= parseFloat(s.paddingTop) || 0;
      out.bottom -= parseFloat(s.paddingBottom) || 0;
    } else if (box && box[0] === 'border-box') {
      out.left += parseFloat(s.borderLeftWidth) || 0;
      out.right += parseFloat(s.borderRightWidth) || 0;
      out.top += parseFloat(s.borderTopWidth) || 0;
      out.bottom += parseFloat(s.borderBottomWidth) || 0;
    }
    return out;
  }

  // The rect an entry of a clip chain clips to, in viewport coordinates.
  function entryRect(entry) {
    if (entry.inset) return insetRect(entry.el, entry.inset);
    const c = clipRect(entry.el);
    if (entry.marginX || entry.marginY) {
      const m = clipMargin(entry.el);
      if (m) {
        if (entry.marginX) {
          c.left -= m.left * c.sx;
          c.right += m.right * c.sx;
        }
        if (entry.marginY) {
          c.top -= m.top * c.sy;
          c.bottom += m.bottom * c.sy;
        }
      }
    }
    return c;
  }

  // The ancestors whose overflow applies to `el` (nearest first), following
  // containing blocks so absolutely and fixed positioned boxes escape the
  // ancestors that do not contain them. `fixed` is true when the chain ends at
  // the viewport through a fixed box, which does not scroll with the page.
  function clipChain(el, includeSelf) {
    const own = [];
    if (includeSelf) {
      const k = clipKind(el);
      if (k) own.push(k);
      const cp = clipPathKind(el);
      if (cp) own.push(cp);
    }
    const up = chainFrom(el.parentElement, posMode(el));
    return own.length ? { chain: own.concat(up.chain), fixed: up.fixed } : up;
  }

  // The chain from ancestor `start` up, for a box positioned as `startMode`.
  // It depends only on styles, so it is memoised per ancestor and mode: deep
  // trees share their tails instead of each element walking to the root.
  const chainMemo = { normal: new Map(), absolute: new Map(), fixed: new Map() };
  function chainFrom(start, startMode) {
    const stack = [];
    let a = start;
    let mode = startMode;
    let base = null;
    for (;;) {
      if (!a || a === html) {
        base = { chain: [], fixed: mode === 'fixed' };
        break;
      }
      const hit = chainMemo[mode].get(a);
      if (hit) {
        base = hit;
        break;
      }
      const s = style(a);
      const contains =
        mode === 'normal' ||
        (mode === 'absolute' && (s.position !== 'static' || transformish(s))) ||
        (mode === 'fixed' && transformish(s));
      const head = [];
      if (contains && !(a === body && bodyPropagates)) {
        const k = clipKind(a);
        if (k) head.push(k);
      }
      // A clip-path clips every descendant, contained or not.
      const cp = clipPathKind(a);
      if (cp) head.push(cp);
      stack.push({ a: a, mode: mode, head: head });
      if (contains) mode = posMode(a);
      a = a.parentElement;
    }
    for (let i = stack.length - 1; i >= 0; i--) {
      const f = stack[i];
      if (f.head.length) base = { chain: f.head.concat(base.chain), fixed: base.fixed };
      chainMemo[f.mode].set(f.a, base);
    }
    return base;
  }

  // The padding box of a clipping ancestor, in viewport coordinates. client*
  // are layout sizes; under a scaled ancestor the rect is scaled and they are
  // not, so they are scaled by rect/offset size. sx and sy carry the scale for
  // scroll offsets, which are layout sizes too.
  function clipRect(el) {
    const r = el.getBoundingClientRect();
    const sx = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1;
    const sy = el.offsetHeight > 0 ? r.height / el.offsetHeight : 1;
    const left = r.left + el.clientLeft * sx;
    const top = r.top + el.clientTop * sy;
    return { left: left, top: top, right: left + el.clientWidth * sx, bottom: top + el.clientHeight * sy, sx: sx, sy: sy };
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
    const o = {
      check: check,
      selector: selectorPath(el),
      label: extra.label || labelOf(el, false),
      box: boxOf(r, extra.dx, extra.dy),
      culprit: extra.culprit || null,
      px: Math.max(0, Math.round(extra.px || 0)),
      side: extra.side || null,
      message: extra.message,
    };
    if (extra.covered != null) o.covered = extra.covered;
    return o;
  }

  function insideAny(el, set) {
    if (!set.size) return false;
    for (let n = el.parentElement; n; n = n.parentElement) if (set.has(n)) return true;
    return false;
  }

  function intersects(a, b) {
    return a.left < b.right - tol && a.right > b.left + tol && a.top < b.bottom - tol && a.bottom > b.top + tol;
  }

  // True for a box nobody can see: entirely outside an overflow:hidden/clip
  // ancestor (a closed menu, an off-screen slide), or entirely left or right
  // of the viewport. A scroll container on an axis ends the search on that
  // axis: what is past it can be scrolled into view, so it is measured.
  function parkedOutOfSight(el, r) {
    let doneX = false;
    let doneY = false;
    for (const entry of clipChain(el, false).chain) {
      const c = entryRect(entry);
      if (!doneX && entry.x === 'clip' && (r.right <= c.left || r.left >= c.right)) return true;
      if (!doneY && entry.y === 'clip' && (r.bottom <= c.top || r.top >= c.bottom)) return true;
      if (entry.x === 'scroll') doneX = true;
      if (entry.y === 'scroll') doneY = true;
      if (doneX && doneY) break;
    }
    return !doneX && (r.right <= 0 || r.left >= vw);
  }

  // Why a box that is entirely outside its clip, or outside the viewport on a
  // side nobody can scroll to, is there on purpose ('' when nothing says so).
  // `clipEl` is the clipping box, or null for the viewport; `gap` is how far
  // the near edge of the box is past the edge.
  const FAR = 1000;
  function parkedOnPurpose(el, entry, axis, gap) {
    const clipEl = entry ? entry.el : null;
    // left:-9999px, a transform far off screen.
    if (gap >= FAR) return 'far';
    // A closed menu or accordion: the clip is collapsed on that axis.
    if (entry) {
      const c = entryRect(entry);
      if ((axis === 'x' ? c.right - c.left : c.bottom - c.top) <= tol) return 'collapsed';
    }
    for (let n = el; isElement(n) && n !== clipEl && n !== html; n = n.parentElement) {
      const s = style(n);
      // Placed there by its own offsets: a skip link, a parked tooltip.
      if (s.position === 'absolute' || s.position === 'fixed') return 'positioned';
      // An off-canvas panel or a slider track moved by a transform.
      if ((s.transform && s.transform !== 'none') || (s.translate && s.translate !== 'none')) return 'transform';
      // Image replacement.
      if (parseFloat(s.textIndent)) return 'text-indent';
    }
    if (clipEl && parseFloat(style(clipEl).textIndent)) return 'text-indent';
    return '';
  }

  // Whether a box that is entirely out of sight is worth reporting: a control,
  // or something that paints.
  function worthReporting(el, r) {
    return isInteractive(el) || contentIn(el, [r]);
  }

  // An open modal: [aria-modal="true"], or a <dialog> opened with
  // showModal(). A cookie banner with role=dialog, or a dialog opened with
  // show(), is not modal and excuses nothing.
  const MODAL = '[aria-modal="true"], dialog[open]';
  function isModal(m) {
    if (m.getAttribute('aria-modal') === 'true') return true;
    try {
      return m.matches(':modal');
    } catch (e) {
      return false;
    }
  }
  function openModal() {
    for (const m of doc.querySelectorAll(MODAL)) if (isModal(m) && visibleRect(m)) return m;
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
  // area of its scroll container, on a side nobody can scroll to, on either
  // axis. A box entirely outside is reported unless parkedOnPurpose says it
  // was put there on purpose.
  const AXES = {
    x: { lo: 'left', hi: 'right', scroll: 'scrollLeft', scale: 'sx' },
    y: { lo: 'top', hi: 'bottom', scroll: 'scrollTop', scale: 'sy' },
  };

  // Against the nearest scroll container on the axis: content before the side
  // it scrolls from is out of reach.
  function scrollerHit(r, box, axis) {
    const A = AXES[axis];
    const c = clipRect(box);
    const side = startSide(box, axis);
    const note = overflowNote(box, axis);
    const name = shortName(box);
    const offset = box[A.scroll] * c[A.scale];
    if (side === A.lo) {
      const origin = c[A.lo] - offset;
      if (r[A.hi] <= origin + tol) return null;
      const amt = origin - r[A.lo];
      if (amt <= tol) return null;
      return {
        side: side,
        px: amt,
        culprit: culpritOf(box, note),
        message: 'starts ' + Math.round(amt) + 'px before the ' + side + ' edge of ' + name + ' (' + note + '), which cannot scroll that way',
      };
    }
    const origin = c[A.hi] - offset;
    if (r[A.lo] >= origin - tol) return null;
    const amt = r[A.hi] - origin;
    if (amt <= tol) return null;
    return {
      side: side,
      px: amt,
      culprit: culpritOf(box, note),
      message: 'ends ' + Math.round(amt) + 'px past the ' + side + ' edge of ' + name + ' (' + note + '), which cannot scroll that way',
    };
  }

  // Against the viewport. The document never scrolls to negative positions,
  // so the start sides (left, or right in a right-to-left document, and top)
  // are out of reach. The end sides are out of reach inside a fixed box, and
  // on the x axis when the viewport clips; a clipped y axis is scrollLock's.
  function viewportHit(el, r, cc, axis) {
    const A = AXES[axis];
    const size = axis === 'x' ? vw : vh;
    const startLo = axis === 'y' || !rootRtl;
    const start = startLo ? A.lo : A.hi;
    const end = startLo ? A.hi : A.lo;
    const outside = r[A.hi] <= tol ? A.lo : r[A.lo] >= size - tol ? A.hi : '';
    if (outside) {
      const pastStart = outside === start;
      const cut = !pastStart && !cc.fixed && axis === 'x' && vpX === 'clip';
      // Past the end of a page that scrolls there: reachable.
      if (!pastStart && !cc.fixed && !cut) return null;
      const gap = outside === A.lo ? -r[A.hi] : r[A.lo] - size;
      if (parkedOnPurpose(el, null, axis, gap) || !worthReporting(el, r)) return null;
      const px = outside === A.lo ? -r[A.lo] : r[A.hi] - size;
      const where = 'is entirely past the ' + outside + ' edge of the viewport';
      if (cut) {
        return {
          side: outside,
          px: px,
          culprit: culpritOf(vpSource, overflowNote(vpSource, 'x')),
          message: where + ', cut by ' + shortName(vpSource) + ' (' + overflowNote(vpSource, 'x') + '), no scroll path',
        };
      }
      return {
        side: outside,
        px: px,
        culprit: null,
        message: where + (pastStart ? ', where the page cannot scroll' : ' inside a position:fixed box, which does not scroll'),
      };
    }
    const loAmt = -r[A.lo];
    const hiAmt = r[A.hi] - size;
    const startAmt = startLo ? loAmt : hiAmt;
    const endAmt = startLo ? hiAmt : loAmt;
    if (startAmt > tol) {
      return {
        side: start,
        px: startAmt,
        culprit: null,
        message: 'extends ' + Math.round(startAmt) + 'px past the ' + start + ' edge of the viewport, where the page cannot scroll',
      };
    }
    if (endAmt > tol && cc.fixed) {
      return {
        side: end,
        px: endAmt,
        culprit: null,
        message: 'extends ' + Math.round(endAmt) + 'px past the ' + end + ' edge of the viewport inside a position:fixed box, which does not scroll',
      };
    }
    if (endAmt > tol && axis === 'x' && vpX === 'clip') {
      return {
        side: end,
        px: endAmt,
        culprit: culpritOf(vpSource, overflowNote(vpSource, 'x')),
        message:
          'extends ' + Math.round(endAmt) + 'px past the ' + end + ' edge of the viewport, cut by ' +
          shortName(vpSource) + ' (' + overflowNote(vpSource, 'x') + '), no scroll path',
      };
    }
    return null;
  }

  function axisHit(el, r, cc, axis) {
    for (const entry of cc.chain) {
      if (!entry[axis]) continue;
      // Clipped by overflow:hidden: that is clippedContent's job.
      if (entry[axis] !== 'scroll') return null;
      return scrollerHit(r, entry.el, axis);
    }
    return viewportHit(el, r, cc, axis);
  }

  checks.unreachableOverflow = function () {
    const out = [];
    const reported = new Set();
    each(function (el, r) {
      // The body's own box moves with a collapsed child margin and its
      // background belongs to the canvas: judge its children instead.
      if (el === body) return;
      if (insideAny(el, reported)) return;
      const cc = clipChain(el, false);
      const hit = axisHit(el, r, cc, 'x') || axisHit(el, r, cc, 'y');
      if (hit) {
        reported.add(el);
        out.push(offender('unreachableOverflow', el, r, hit));
      }
    });
    return out;
  };
  // <<< check: unreachableOverflow

  // >>> check: clippedContent
  // A box, or the text of an element, cut by an overflow:hidden/clip ancestor
  // with no scroll container in between. A box cut on a side where it paints
  // nothing (no background, border, text or media there) is not reported, and a
  // box entirely outside the clip is reported unless parkedOnPurpose excuses it.
  function paints(el) {
    const s = style(el);
    if (s.backgroundImage && s.backgroundImage !== 'none') return true;
    if (s.backgroundColor && !/rgba\(.*,\s*0\)$|transparent/.test(s.backgroundColor)) return true;
    if (parseFloat(s.borderTopWidth) || parseFloat(s.borderRightWidth) || parseFloat(s.borderBottomWidth) || parseFloat(s.borderLeftWidth)) {
      return true;
    }
    return !!(s.boxShadow && s.boxShadow !== 'none');
  }

  function textRects(node) {
    const range = doc.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects()).filter((q) => q.width > 0 && q.height > 0);
    range.detach && range.detach();
    return rects;
  }

  // Whether anything visible inside `el` lies in one of the cut regions.
  function contentIn(el, regions) {
    if (paints(el) || REPLACED.test(el.tagName)) return true;
    const walker = doc.createTreeWalker(el, 1 | 4, {
      acceptNode: function (n) {
        if (n.nodeType === 1) return hiddenBy(n) || style(n).display === 'none' ? 2 : 1;
        return 1;
      },
    });
    let seen = 0;
    for (let n = walker.nextNode(); n && seen < 5000; n = walker.nextNode()) {
      seen++;
      if (n.nodeType === 3) {
        if (!norm(n.nodeValue)) continue;
        if (style(n.parentElement).visibility !== 'visible') continue;
        for (const q of textRects(n)) for (const g of regions) if (intersects(q, g)) return true;
      } else if (n.ownerSVGElement) {
        continue;
      } else if (REPLACED.test(n.tagName) || paints(n)) {
        if (style(n).visibility !== 'visible') continue;
        const q = n.getBoundingClientRect();
        for (const g of regions) if (intersects(q, g)) return true;
      }
    }
    return false;
  }

  function isEllipsis(el) {
    const s = style(el);
    if (s.textOverflow === 'ellipsis') return 'text-overflow:ellipsis';
    const clamp = s.webkitLineClamp || s.lineClamp || s.getPropertyValue('-webkit-line-clamp');
    if (clamp && clamp !== 'none') return 'line-clamp:' + clamp;
    return '';
  }

  function hasFullText(el) {
    const full = norm(el.textContent).toLowerCase();
    if (!full) return true;
    for (let n = el; isElement(n) && n !== body; n = n.parentElement) {
      for (const attr of ['title', 'aria-label']) {
        const v = norm(n.getAttribute(attr)).toLowerCase();
        if (v && v.indexOf(full) !== -1) return true;
      }
    }
    return false;
  }

  function outsideCut(entry, axis, side, px, gap) {
    return { entry: entry, outside: true, axis: axis, gap: gap, cuts: [{ side: side, px: px }] };
  }

  // The first cut along the clip chain of a rect, per axis, stopping at a
  // scroll container (the content is reachable from there). `outside` is set
  // when the rect is entirely outside the clip.
  function findCut(r, chain) {
    let doneX = false;
    let doneY = false;
    for (const entry of chain) {
      if (doneX && doneY) break;
      const c = entryRect(entry);
      const cuts = [];
      if (!doneX && entry.x === 'clip') {
        if (r.right <= c.left + tol) return outsideCut(entry, 'x', 'left', c.left - r.left, c.left - r.right);
        if (r.left >= c.right - tol) return outsideCut(entry, 'x', 'right', r.right - c.right, r.left - c.right);
        if (c.left - r.left > tol) cuts.push({ side: 'left', px: c.left - r.left, region: { left: r.left, right: c.left, top: r.top, bottom: r.bottom } });
        if (r.right - c.right > tol) cuts.push({ side: 'right', px: r.right - c.right, region: { left: c.right, right: r.right, top: r.top, bottom: r.bottom } });
      }
      if (!doneY && entry.y === 'clip') {
        if (r.bottom <= c.top + tol) return outsideCut(entry, 'y', 'top', c.top - r.top, c.top - r.bottom);
        if (r.top >= c.bottom - tol) return outsideCut(entry, 'y', 'bottom', r.bottom - c.bottom, r.top - c.bottom);
        if (c.top - r.top > tol) cuts.push({ side: 'top', px: c.top - r.top, region: { left: r.left, right: r.right, top: r.top, bottom: c.top } });
        if (r.bottom - c.bottom > tol) cuts.push({ side: 'bottom', px: r.bottom - c.bottom, region: { left: r.left, right: r.right, top: c.bottom, bottom: r.bottom } });
      }
      if (cuts.length) return { entry: entry, cuts: cuts };
      if (entry.x === 'scroll') doneX = true;
      if (entry.y === 'scroll') doneY = true;
    }
    return null;
  }

  function cutWords(cuts) {
    cuts = cuts.slice().sort((a, b) => b.px - a.px);
    return cuts.map((c) => Math.round(c.px) + 'px on the ' + c.side).join(' and ');
  }

  function unionRect(rects) {
    if (!rects.length) return null;
    const u = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const q of rects) {
      u.left = Math.min(u.left, q.left);
      u.top = Math.min(u.top, q.top);
      u.right = Math.max(u.right, q.right);
      u.bottom = Math.max(u.bottom, q.bottom);
    }
    u.width = u.right - u.left;
    u.height = u.bottom - u.top;
    return u;
  }

  checks.clippedContent = function () {
    const out = [];
    const reported = new Set();

    function report(el, r, found, isText, ellipsis) {
      const by = found.entry.el;
      const reason = ellipsis || found.entry.reason || overflowNote(by);
      const px = Math.max.apply(null, found.cuts.map((c) => c.px));
      const side = found.cuts.slice().sort((a, b) => b.px - a.px)[0].side;
      const byName = by === el ? 'its own box' : shortName(by);
      let message = found.outside
        ? (isText ? 'text ' : '') + 'entirely past the ' + side + ' edge of ' + byName + ' (' + reason + ')'
        : (isText ? 'text cut ' : 'cut ') + cutWords(found.cuts) + ' by ' + byName + ' (' + reason + ')';
      message += ellipsis ? ', no title or aria-label with the full text' : ', no scroll path';
      reported.add(el);
      out.push(
        offender('clippedContent', el, r, {
          label: labelOf(el, isText),
          culprit: culpritOf(by, reason),
          px: px,
          side: side,
          message: message,
        })
      );
    }

    each(function (el, r) {
      if (reported.has(el) || insideAny(el, reported)) return;

      // The element's own box against its clipping ancestors.
      const found = findCut(r, clipChain(el, false).chain);
      if (found) {
        const ell = isEllipsis(found.entry.el);
        if (found.outside) {
          // Entirely out of sight: reported unless something says it is parked
          // there on purpose. Under an ellipsis or line clamp it is the clamp.
          if (!ell && !parkedOnPurpose(el, found.entry, found.axis, found.gap) && worthReporting(el, r)) {
            report(el, r, found, false, '');
          }
          return;
        }
        if (ell) {
          // Inline content of an ellipsis/line-clamp box: judged as that box's text.
          const by = found.entry.el;
          if (!reported.has(by) && !(allowEllipsisWithTitle && hasFullText(by))) {
            report(by, by.getBoundingClientRect(), found, true, ell);
          }
          return;
        }
        if (contentIn(el, found.cuts.map((c) => c.region))) {
          report(el, r, found, false, '');
          return;
        }
      }

      // The element's own text, which can run past its box (nowrap, long
      // words) and is clipped by the element itself or by its ancestors.
      const texts = [];
      for (const n of el.childNodes) if (n.nodeType === 3 && norm(n.nodeValue)) texts.push.apply(texts, textRects(n));
      if (!texts.length) return;
      const t = unionRect(texts);
      const ell = isEllipsis(el);
      if (ell) {
        // Ellipsis hides the cut text from layout rects in some engines; the
        // scroll size of the element is the reliable measure.
        const own = clipKind(el);
        if (!own) return;
        const extraX = own.x === 'clip' ? el.scrollWidth - el.clientWidth : 0;
        const extraY = own.y === 'clip' ? el.scrollHeight - el.clientHeight : 0;
        if (extraX <= tol && extraY <= tol) return;
        if (allowEllipsisWithTitle && hasFullText(el)) return;
        const cuts = [];
        if (extraX > tol) cuts.push({ side: rootRtl ? 'left' : 'right', px: extraX });
        if (extraY > tol) cuts.push({ side: 'bottom', px: extraY });
        report(el, r, { entry: own, cuts: cuts }, true, ell);
        return;
      }
      const tf = findCut(t, clipChain(el, true).chain);
      if (!tf) return;
      const byEll = isEllipsis(tf.entry.el);
      if (tf.outside) {
        if (!byEll && !parkedOnPurpose(el, tf.entry, tf.axis, tf.gap)) report(el, r, tf, true, '');
        return;
      }
      if (byEll && allowEllipsisWithTitle && hasFullText(tf.entry.el)) return;
      report(el, r, tf, true, byEll);
    });
    return out;
  };
  // <<< check: clippedContent

  // >>> check: scrollLock
  // The document cannot scroll while content runs below the viewport and no
  // modal dialog is open. Scroll locks set for a modal and never removed are the
  // usual cause.
  checks.scrollLock = function () {
    const bs = style(body);
    let lock = null;
    if (bs.position === 'fixed') lock = { el: body, reason: 'position:fixed' };
    else if (vpY === 'clip') {
      // html clips, and body, no taller than the viewport, scrolls instead: an
      // app shell, not a lock.
      if (!bodyPropagates && body !== html && kind(bs.overflowY) === 'scroll' && body.getBoundingClientRect().bottom <= vh + tol) return [];
      lock = { el: vpSource, reason: overflowNote(vpSource, 'y') };
    }
    else if (!bodyPropagates && body !== html && kind(bs.overflowY) === 'clip' && body.scrollHeight > body.clientHeight + tol) {
      lock = { el: body, reason: overflowNote(body, 'y') };
    }
    if (!lock) return [];
    const extent = Math.max(html.scrollHeight, body.scrollHeight, body.getBoundingClientRect().height);
    const below = extent - vh;
    if (below <= tol) return [];
    if (openModal()) return [];
    return [
      offender('scrollLock', lock.el, lock.el.getBoundingClientRect(), {
        label: 'document',
        culprit: culpritOf(lock.el, lock.reason),
        px: below,
        side: 'bottom',
        message:
          'page cannot scroll (' + lock.reason + ' on ' + shortName(lock.el) + '), ' + Math.round(below) +
          'px of content below the viewport is out of reach and no modal dialog is open',
      }),
    ];
  };
  // <<< check: scrollLock

  // >>> check: fixedOverlap
  // A fixed or sticky box sits on top of a control even after the control is
  // scrolled into view (for the last control on a page, that is the page
  // scrolled to its end). Probed with elementFromPoint at the control's centre.
  function stuckAncestor(el) {
    for (let n = el; isElement(n) && n !== html; n = n.parentElement) {
      const p = style(n).position;
      if (p === 'fixed' || p === 'sticky') return n;
    }
    return null;
  }

  // scrollIntoView scrolls every container on the way, overflow:hidden ones
  // included. Record each box that can scroll or already is scrolled, and put
  // them all back afterwards, so the check leaves the page as it found it.
  function saveScrolls() {
    const saved = [];
    for (const el of doc.querySelectorAll('*')) {
      if (el === html || el === doc.scrollingElement) continue;
      if (el.scrollLeft || el.scrollTop || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) {
        saved.push([el, el.scrollLeft, el.scrollTop]);
      }
    }
    return saved;
  }

  function restoreScrolls(saved) {
    for (const [el, x, y] of saved) {
      if (el.scrollLeft === x && el.scrollTop === y) continue;
      try {
        el.scrollTo({ left: x, top: y, behavior: 'instant' });
      } catch (e) {
        el.scrollLeft = x;
        el.scrollTop = y;
      }
    }
  }

  checks.fixedOverlap = function () {
    const saved = saveScrolls();
    try {
      return probeFixedOverlap();
    } finally {
      restoreScrolls(saved);
    }
  };

  const PROBES = [[1 / 2, 1 / 2]];
  for (const fy of [1 / 6, 1 / 2, 5 / 6]) for (const fx of [1 / 6, 1 / 2, 5 / 6]) if (fx !== 1 / 2 || fy !== 1 / 2) PROBES.push([fx, fy]);

  // The fixed or sticky box on top of `el` at a point, or null.
  function coverAt(el, own, x, y) {
    const hit = doc.elementFromPoint(x, y);
    if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return null;
    const cover = stuckAncestor(hit);
    if (!cover || cover.contains(el) || isExcluded(cover)) return null;
    // Part of the same fixed or sticky box as the control.
    if (own && (own === cover || own.contains(cover))) return null;
    return cover;
  }

  function probeFixedOverlap() {
    const out = [];
    let anyStuck = false;
    for (const el of doc.querySelectorAll('body *')) {
      const p = style(el).position;
      if ((p === 'fixed' || p === 'sticky') && visibleRect(el)) {
        anyStuck = true;
        break;
      }
    }
    if (!anyStuck) return out;
    const modal = openModal();
    each(function (el) {
      if (!isInteractive(el) || isDisabled(el)) return;
      if (modal && !modal.contains(el)) return;
      try {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      } catch (e) {
        el.scrollIntoView();
      }
      const r = el.getBoundingClientRect();
      const own = stuckAncestor(el);
      // A 3x3 grid of points inset from the edges, centre first: a bar over
      // the lower third of a tall button misses the centre.
      let probes = 0;
      let covered = 0;
      let cover = null;
      for (const [fx, fy] of PROBES) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
        probes++;
        const c = coverAt(el, own, x, y);
        if (!c) continue;
        covered++;
        if (!cover) cover = c;
      }
      if (!cover) return;
      const cr = cover.getBoundingClientRect();
      const ow = Math.max(0, Math.min(r.right, cr.right) - Math.max(r.left, cr.left));
      const oh = Math.max(0, Math.min(r.bottom, cr.bottom) - Math.max(r.top, cr.top));
      const px = cr.width >= cr.height ? oh : ow;
      const pos = style(cover).position;
      out.push(
        offender('fixedOverlap', el, r, {
          dx: w.scrollX,
          dy: w.scrollY,
          culprit: culpritOf(cover, 'position:' + pos),
          px: px,
          side: null,
          covered: Math.round((covered / probes) * 100) / 100,
          message:
            'covered ' + Math.round(px) + 'px by ' + shortName(cover) + ' (position:' + pos + ') even when scrolled into view (' +
            covered + ' of ' + probes + ' points)',
        })
      );
    });
    return out;
  }
  // <<< check: fixedOverlap

  // >>> check: tapTargets
  // Controls smaller than minTapSize on a touch or narrow viewport. Exempt: a
  // link inline in a sentence, a target with no other target within the
  // minimum's circle (WCAG 2.5.8 spacing), and a small target inside a larger one.
  function isTouch() {
    if (opts.touch === true) return true;
    if (opts.touch === false) return false;
    let coarse = false;
    try {
      coarse = w.matchMedia('(pointer: coarse)').matches;
    } catch (e) {
      coarse = false;
    }
    return coarse || (w.navigator && w.navigator.maxTouchPoints > 0) || vw <= 768;
  }

  // Whether a block has words of its own once its controls' text is taken
  // out. Cached per block: a paragraph with many links is read once.
  const proseCache = new Map();
  function hasProse(block) {
    if (proseCache.has(block)) return proseCache.get(block);
    let text = block.textContent;
    for (const t of block.querySelectorAll(INTERACTIVE)) {
      const tt = t.textContent;
      if (tt) text = text.split(tt).join(' ');
    }
    const v = /[\p{L}\p{N}]{2,}/u.test(text);
    proseCache.set(block, v);
    return v;
  }

  function inlineInText(el) {
    const s = style(el);
    if (s.display !== 'inline') return false;
    let block = el.parentElement;
    while (block && /^inline|contents/.test(style(block).display) && block !== body) block = block.parentElement;
    if (!block) return false;
    return hasProse(block);
  }

  function targetRect(el, r) {
    if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) {
      const label = el.closest('label') || (el.id ? doc.querySelector('label[for="' + esc(el.id) + '"]') : null);
      const lr = label && visibleRect(label);
      if (lr) return unionRect([r, lr]);
    }
    return r;
  }

  function circleHitsRect(cx, cy, rad, q) {
    const nx = Math.max(q.left, Math.min(cx, q.right));
    const ny = Math.max(q.top, Math.min(cy, q.bottom));
    const dx = cx - nx;
    const dy = cy - ny;
    return dx * dx + dy * dy < (rad - tol) * (rad - tol);
  }

  checks.tapTargets = function () {
    const out = [];
    if (!isTouch()) return out;
    const targets = [];
    each(function (el, r) {
      if (!isInteractive(el) || isDisabled(el)) return;
      if (parkedOutOfSight(el, r)) return;
      targets.push({ el: el, r: targetRect(el, r) });
    });
    const small = (t) => t.r.width < minTap.width - 0.5 || t.r.height < minTap.height - 0.5;
    const rad = Math.min(minTap.width, minTap.height) / 2;
    const spacing = opts.tapSpacing !== false;

    // Big targets by element, for the small-inside-a-larger-one exemption.
    const big = new Set();
    for (const t of targets) {
      t.small = small(t);
      if (!t.small) big.add(t.el);
    }
    function insideBig(el) {
      for (let n = el.parentElement; n; n = n.parentElement) if (big.has(n)) return true;
      return false;
    }

    // A grid of buckets the size of the circle's diameter: a target can only
    // crowd one whose centre is within that distance, so only the buckets
    // around a centre are looked at. Small targets go in by centre, big ones
    // in every bucket their box touches.
    const cell = Math.max(2 * rad, 8);
    const grid = new Map();
    function cellsOf(left, top, right, bottom, fn) {
      for (let i = Math.floor(left / cell); i <= Math.floor(right / cell); i++) {
        for (let j = Math.floor(top / cell); j <= Math.floor(bottom / cell); j++) fn(i + ',' + j);
      }
    }
    if (spacing) {
      for (const t of targets) {
        t.cx = t.r.left + t.r.width / 2;
        t.cy = t.r.top + t.r.height / 2;
        const add = (k) => {
          let b = grid.get(k);
          if (!b) grid.set(k, (b = []));
          b.push(t);
        };
        if (t.small) cellsOf(t.cx, t.cy, t.cx, t.cy, add);
        else cellsOf(t.r.left, t.r.top, t.r.right, t.r.bottom, add);
      }
    }

    function crowds(t, o) {
      if (o === t || o.el.contains(t.el) || t.el.contains(o.el)) return false;
      if (o.small) return Math.hypot(t.cx - o.cx, t.cy - o.cy) < 2 * rad - tol;
      return circleHitsRect(t.cx, t.cy, rad, o.r);
    }

    function crowded(t) {
      const seen = new Set();
      let found = false;
      cellsOf(t.cx - 2 * rad, t.cy - 2 * rad, t.cx + 2 * rad, t.cy + 2 * rad, (k) => {
        if (found) return;
        for (const o of grid.get(k) || []) {
          if (seen.has(o)) continue;
          seen.add(o);
          if (crowds(t, o)) {
            found = true;
            return;
          }
        }
      });
      return found;
    }

    for (const t of targets) {
      if (!t.small) continue;
      if (inlineInText(t.el)) continue;
      if (insideBig(t.el)) continue;
      if (spacing && !crowded(t)) continue;
      const wpx = Math.round(t.r.width);
      const hpx = Math.round(t.r.height);
      out.push(
        offender('tapTargets', t.el, t.r, {
          px: Math.max(minTap.width - t.r.width, minTap.height - t.r.height),
          message:
            wpx + 'x' + hpx + 'px, under the ' + minTap.width + 'x' + minTap.height + 'px minimum' +
            (spacing ? ', with another target inside its ' + Math.round(rad * 2) + 'px circle' : ''),
        })
      );
    }
    return out;
  };
  // <<< check: tapTargets

  const names = opts.checks ? [].concat(opts.checks) : ORDER.filter((n) => checks[n]);
  // An empty list would pass every page without checking anything.
  if (!names.length) throw new Error('layout-guards: checks is empty. Known: ' + Object.keys(checks).join(', '));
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
