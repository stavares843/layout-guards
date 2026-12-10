
export type CheckName = 'unreachableOverflow' | 'clippedContent' | 'scrollLock' | 'fixedOverlap' | 'tapTargets';

export interface LayoutGuardOptions {
  /** Checks to run. Default: all five. */
  checks?: CheckName[];
  /** Elements matching any of these selectors (and their descendants) are skipped. */
  exclude?: string | string[];
  /** Minimum tap target size in CSS px. Default 44 (44x44). */
  minTapSize?: number | { width: number; height: number };
  /** Allow ellipsis / line-clamp text whose title or aria-label carries the full text. Default true. */
  allowEllipsisWithTitle?: boolean;
  /** Only check elements inside this root (a selector, or an element in Cypress). Default: body. */
  root?: string | Element;
  /** Sub-pixel slack in px before something counts as out of bounds. Default 1. */
  tolerance?: number;
  /** Whether tapTargets runs: 'auto' (touch, coarse pointer or a viewport up to 768px wide), true or false. Default 'auto'. */
  touch?: 'auto' | boolean;
  /** Apply the WCAG 2.5.8 spacing exception to small targets. Default true. */
  tapSpacing?: boolean;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Culprit {
  /** CSS selector path of the ancestor (or fixed box) responsible. */
  selector: string;
  /** Short tag.class name, as used in the report. */
  label: string;
  /** The CSS that causes it, e.g. "overflow:hidden" or "position:fixed". */
  reason: string;
}

export interface Offender {
  check: CheckName;
  /** CSS selector path to the element. */
  selector: string;
  /** Short label: `button "Save"` or `table.billing-history`. */
  label: string;
  /** Bounding box in document coordinates. */
  box: Box;
  culprit: Culprit | null;
  /** How many px are cut, covered, out of reach, or missing from the tap size. */
  px: number;
  side: 'left' | 'right' | 'top' | 'bottom' | null;
  /** The text after the label in the report line. */
  message: string;
  /** fixedOverlap only: the share of the 3x3 probe points that are covered, 0 to 1. */
  covered?: number;
}

export type LayoutResults = Partial<Record<CheckName, Offender[]>>;

// Browser-side core. runLayoutGuards must stay self-contained: Playwright serialises it into the page,
// and Cypress calls it with the app window. Boxes are in document coordinates.

export function runLayoutGuards(options?: LayoutGuardOptions, win?: Window): LayoutResults {
  // Types are declared inside: they are erased, and the function must not reference anything outside itself.
  type El = HTMLElement;
  type Edges = { left: number; right: number; top: number; bottom: number };
  type Rect = Edges & { width: number; height: number };
  type ScaledEdges = Edges & { sx: number; sy: number };
  type Axis = 'x' | 'y';
  type Side = 'left' | 'right' | 'top' | 'bottom';
  type ClipMode = 'clip' | 'scroll' | null;
  type ClipEntry = { el: El; x: ClipMode; y: ClipMode; reason: string; marginX?: boolean; marginY?: boolean; inset?: string };
  type Chain = { chain: ClipEntry[]; fixed: boolean };
  type PosMode = 'normal' | 'absolute' | 'fixed';
  type Hit = { side: Side; px: number; culprit: Culprit | null; message: string };
  type Extra = { label?: string; dx?: number; dy?: number; culprit?: Culprit | null; px?: number; side?: Side | null; message: string; covered?: number };
  type Cut = { side: Side; px: number; region?: Edges };
  type Found = { entry: ClipEntry; cuts: Cut[]; outside?: boolean; axis?: Axis; gap?: number };
  type Target = { el: El; r: Rect; small?: boolean; cx?: number; cy?: number };

  const w = (win || window) as Window & typeof globalThis;
  const doc = w.document;
  const opts = options || {};
  const html = doc.documentElement;
  const body = doc.body || html;

  const ORDER: CheckName[] = ['unreachableOverflow', 'clippedContent', 'scrollLock', 'fixedOverlap', 'tapTargets'];
  const tol = typeof opts.tolerance === 'number' ? opts.tolerance : 1;
  const minTap = (function () {
    const m = opts.minTapSize == null ? 44 : opts.minTapSize;
    if (typeof m === 'number') return { width: m, height: m };
    return { width: m.width, height: m.height };
  })();
  const allowEllipsisWithTitle = opts.allowEllipsisWithTitle !== false;
  const exclude = ([] as string[]).concat(opts.exclude || []).filter(Boolean).join(', ');
  const root = (typeof opts.root === 'string' ? doc.querySelector(opts.root) : opts.root || body) as El | null;
  if (!root) throw new Error('layout-guards: root not found: ' + opts.root);

  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, ' +
    '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], ' +
    '[role="tab"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])';
  const SKIP_TAGS = /^(SCRIPT|STYLE|LINK|META|TITLE|HEAD|NOSCRIPT|TEMPLATE|BR|WBR|SOURCE|TRACK|PARAM|BASE)$/;
  const REPLACED = /^(IMG|SVG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED|PICTURE|INPUT|SELECT|TEXTAREA|BUTTON|METER|PROGRESS)$/;

  // ---------------------------------------------------------------- helpers

  const styles = new Map<Element, CSSStyleDeclaration>();
  function style(el: Element): CSSStyleDeclaration {
    let s = styles.get(el);
    if (!s) {
      s = w.getComputedStyle(el);
      styles.set(el, s);
    }
    return s;
  }

  function esc(v: string): string {
    if (w.CSS && typeof w.CSS.escape === 'function') return w.CSS.escape(v);
    return String(v).replace(/([^\w-])/g, '\\$1');
  }

  function norm(t: string | null | undefined): string {
    return String(t || '').replace(/\s+/g, ' ').trim();
  }

  function clip(t: string | null | undefined, n: number): string {
    t = norm(t);
    return t.length > n ? t.slice(0, n - 3) + '...' : t;
  }

  function isElement(n: Node | null | undefined): n is El {
    return !!n && n.nodeType === 1;
  }

  function shortName(el: Element): string {
    const tag = el.tagName.toLowerCase();
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) return tag + '#' + el.id;
    const cls = Array.from(el.classList || [])
      .filter((c) => c.length <= 40)
      .slice(0, 2)
      .map((c) => '.' + esc(c))
      .join('');
    return tag + cls;
  }

  // Built from the parts, not by editing shortName: only CSS.escape gets classes like bg-[#fff] right.
  function classPart(el: Element): string {
    return (
      el.tagName.toLowerCase() +
      Array.from(el.classList || [])
        .filter((c) => c.length <= 40)
        .slice(0, 2)
        .map((c) => '.' + esc(c))
        .join('')
    );
  }

  const uniqueIds = new Map<string, boolean>();
  function hasUniqueId(n: Element): boolean {
    if (!n.id) return false;
    if (uniqueIds.has(n.id)) return uniqueIds.get(n.id)!;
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
  const nthCache = new Map<Element, Map<Element, number> & { counts?: Record<string, number> }>();
  function nthOfType(n: Element): number {
    const parent = n.parentElement;
    if (!parent) return 0;
    let m = nthCache.get(parent);
    if (!m) {
      m = new Map() as Map<Element, number> & { counts?: Record<string, number> };
      const counts: Record<string, number> = {};
      for (const c of parent.children) {
        counts[c.tagName] = (counts[c.tagName] || 0) + 1;
        m.set(c, counts[c.tagName]);
      }
      m.counts = counts;
      nthCache.set(parent, m);
    }
    return m.counts![n.tagName] > 1 ? m.get(n)! : 0;
  }

  function selectorPath(el: Element): string {
    const parts: string[] = [];
    for (let n: Element | null = el; isElement(n); n = n.parentElement) {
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

  function accessibleText(el: El): string {
    const aria = el.getAttribute('aria-label');
    if (aria && norm(aria)) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by
        .split(/\s+/)
        .map((id) => doc.getElementById(id))
        .filter(Boolean)
        .map((n) => n!.textContent)
        .join(' ');
      if (norm(t)) return t;
    }
    const own = el.innerText != null ? el.innerText : el.textContent;
    if (norm(own)) return own!;
    return el.getAttribute('title') || el.getAttribute('alt') || (el as HTMLInputElement).value || el.getAttribute('placeholder') || '';
  }

  function isInteractive(el: Element): boolean {
    try {
      return el.matches(INTERACTIVE);
    } catch (e) {
      return false;
    }
  }

  function labelOf(el: El, withText: boolean): string {
    const t = clip(accessibleText(el), 40);
    if (isInteractive(el) && t) return el.tagName.toLowerCase() + ' "' + t + '"';
    if (withText && t) return shortName(el) + ' "' + t + '"';
    return shortName(el);
  }

  function boxOf(r: Rect, dx?: number, dy?: number): Box {
    return {
      x: Math.round(r.left + (dx || 0)),
      y: Math.round(r.top + (dy || 0)),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  }

  function isExcluded(el: Element): boolean {
    if (!exclude) return false;
    return !!el.closest(exclude);
  }

  function isSrOnly(el: Element, s: CSSStyleDeclaration): boolean {
    if ((s.position === 'absolute' || s.position === 'fixed') && s.clip && s.clip !== 'auto') return true;
    const cp = s.clipPath || '';
    if (/inset\(\s*(50|100)%/.test(cp) || /circle\(\s*0(px)?\b/.test(cp)) return true;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1 && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) return true;
    return false;
  }

  // Collapsed content keeps a rect: content-visibility:hidden (hidden="until-found") and closed <details>.
  function collapsedBy(el: Element): string {
    const p = el.parentElement;
    if (!p) return '';
    if (style(p).contentVisibility === 'hidden') return 'content-visibility:hidden';
    if (p.tagName === 'DETAILS' && !(p as HTMLDetailsElement).open && el !== p.querySelector(':scope > summary')) return 'closed details';
    return '';
  }

  // The engine's own verdict catches hiding cases the manual checks do not know about.
  function rendered(el: Element, full: boolean): boolean {
    if (typeof el.checkVisibility !== 'function') return true;
    return el.checkVisibility(
      full ? { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false } : { contentVisibilityAuto: false }
    );
  }

  // Why an element is intentionally invisible, from itself and its ancestors
  // ('' when it is not).
  const hiddenCache = new Map<Element, string>();
  function hiddenBy(el: Element | null): string {
    if (!isElement(el)) return '';
    if (hiddenCache.has(el)) return hiddenCache.get(el)!;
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
  function visibleRect(el: Element): DOMRect | null {
    if (hiddenBy(el)) return null;
    if (style(el).visibility !== 'visible') return null;
    if (!rendered(el, true)) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return r;
  }

  const elements = [root].concat(Array.from(root.querySelectorAll<El>('*'))).filter(function (el) {
    if (SKIP_TAGS.test(el.tagName)) return false;
    if ((el as unknown as SVGElement).ownerSVGElement) return false;
    if (el === html) return false;
    return !isExcluded(el);
  });

  function each(fn: (el: El, r: DOMRect) => void): void {
    for (const el of elements) {
      const r = visibleRect(el);
      if (r) fn(el, r);
    }
  }

  function kind(v: string): ClipMode {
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

  function transformish(s: CSSStyleDeclaration): boolean {
    return !!(
      (s.transform && s.transform !== 'none') ||
      (s.perspective && s.perspective !== 'none') ||
      (s.filter && s.filter !== 'none') ||
      (s.backdropFilter && s.backdropFilter !== 'none') ||
      /paint|layout|strict|content/.test(s.contain || '') ||
      /transform|perspective|filter/.test(s.willChange || '') ||
      (s.containerType && s.containerType !== 'normal')
    );
  }

  function posMode(el: Element): PosMode {
    const p = style(el).position;
    return p === 'fixed' ? 'fixed' : p === 'absolute' ? 'absolute' : 'normal';
  }

  // Per-axis clip mode and its reason. contain:paint clips like overflow:clip on a visible axis.
  function clipKind(el: El): ClipEntry | null {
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
  function clipPathKind(el: El): ClipEntry | null {
    const cp = style(el).clipPath || '';
    if (!/^inset\(/.test(cp) || /calc|var\(/.test(cp)) return null;
    return { el: el, x: 'clip', y: 'clip', reason: 'clip-path:' + cp, inset: cp };
  }

  function insetRect(el: El, cp: string): ScaledEdges {
    const r = el.getBoundingClientRect();
    const sx = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1;
    const sy = el.offsetHeight > 0 ? r.height / el.offsetHeight : 1;
    const parts = cp.slice(6, cp.indexOf(')')).split(/\s+round\s+/)[0].trim().split(/\s+/);
    const len = (t: string, size: number, scale: number) => (/%$/.test(t) ? (parseFloat(t) / 100) * size : (parseFloat(t) || 0) * scale);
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
  function clipMargin(el: Element): Edges | null {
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
  function entryRect(entry: ClipEntry): ScaledEdges {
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

  // Overflow ancestors that apply to `el`, following containing blocks so positioned boxes escape.
  // `fixed`: the chain ends at the viewport through a fixed box, which does not scroll.
  function clipChain(el: El, includeSelf: boolean): Chain {
    const own: ClipEntry[] = [];
    if (includeSelf) {
      const k = clipKind(el);
      if (k) own.push(k);
      const cp = clipPathKind(el);
      if (cp) own.push(cp);
    }
    const up = chainFrom(el.parentElement, posMode(el));
    return own.length ? { chain: own.concat(up.chain), fixed: up.fixed } : up;
  }

  // Memoised per ancestor and mode, since it depends only on styles: deep trees share their tails.
  const chainMemo = { normal: new Map<Element, Chain>(), absolute: new Map<Element, Chain>(), fixed: new Map<Element, Chain>() };
  function chainFrom(start: El | null, startMode: PosMode): Chain {
    const stack: { a: El; mode: PosMode; head: ClipEntry[] }[] = [];
    let a = start;
    let mode = startMode;
    let base: Chain | null = null;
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
      const head: ClipEntry[] = [];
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
      if (f.head.length) base = { chain: f.head.concat(base!.chain), fixed: base!.fixed };
      chainMemo[f.mode].set(f.a, base!);
    }
    return base!;
  }

  // Padding box in viewport coordinates. client* are unscaled layout sizes, so scale them by rect/offset;
  // sx and sy carry that scale for scroll offsets.
  function clipRect(el: El): ScaledEdges {
    const r = el.getBoundingClientRect();
    const sx = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1;
    const sy = el.offsetHeight > 0 ? r.height / el.offsetHeight : 1;
    const left = r.left + el.clientLeft * sx;
    const top = r.top + el.clientTop * sy;
    return { left: left, top: top, right: left + el.clientWidth * sx, bottom: top + el.clientHeight * sy, sx: sx, sy: sy };
  }

  // The side a scroll container scrolls from: content beyond it is out of reach.
  function startSide(el: Element, axis: Axis): Side {
    const s = style(el);
    const flex = /flex/.test(s.display);
    if (axis === 'x') {
      let rtl = s.direction === 'rtl';
      if (flex && s.flexDirection === 'row-reverse') rtl = !rtl;
      return rtl ? 'right' : 'left';
    }
    return flex && s.flexDirection === 'column-reverse' ? 'bottom' : 'top';
  }

  function overflowNote(el: Element, axis?: Axis): string {
    const s = style(el);
    const v = axis === 'x' ? s.overflowX : axis === 'y' ? s.overflowY : s.overflow;
    return 'overflow' + (axis ? '-' + axis : '') + ':' + v;
  }

  function culpritOf(el: Element | null, reason: string): Culprit | null {
    return el ? { selector: selectorPath(el), label: shortName(el), reason: reason } : null;
  }

  function offender(check: CheckName, el: El, r: Rect, extra: Extra): Offender {
    const o: Offender = {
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

  function insideAny(el: Element, set: Set<Element>): boolean {
    if (!set.size) return false;
    for (let n = el.parentElement; n; n = n.parentElement) if (set.has(n)) return true;
    return false;
  }

  function intersects(a: Edges, b: Edges): boolean {
    return a.left < b.right - tol && a.right > b.left + tol && a.top < b.bottom - tol && a.bottom > b.top + tol;
  }

  // Entirely outside a clipping ancestor or left/right of the viewport. A scroll container ends the
  // search on its axis, since what is past it can be scrolled into view.
  function parkedOutOfSight(el: El, r: Edges): boolean {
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

  // Why a box entirely out of sight is there on purpose ('' when nothing says so).
  // `gap` is how far its near edge is past the edge of the clip (or the viewport, when entry is null).
  const FAR = 1000;
  function parkedOnPurpose(el: El, entry: ClipEntry | null, axis: Axis, gap: number): string {
    const clipEl = entry ? entry.el : null;
    // left:-9999px, a transform far off screen.
    if (gap >= FAR) return 'far';
    // A closed menu or accordion: the clip is collapsed on that axis.
    if (entry) {
      const c = entryRect(entry);
      if ((axis === 'x' ? c.right - c.left : c.bottom - c.top) <= tol) return 'collapsed';
    }
    for (let n: Element | null = el; isElement(n) && n !== clipEl && n !== html; n = n.parentElement) {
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
  function worthReporting(el: El, r: Edges): boolean {
    return isInteractive(el) || contentIn(el, [r]);
  }

  // Only true modals excuse anything: a role=dialog banner or a show() dialog does not.
  const MODAL = '[aria-modal="true"], dialog[open]';
  function isModal(m: Element): boolean {
    if (m.getAttribute('aria-modal') === 'true') return true;
    try {
      return m.matches(':modal');
    } catch (e) {
      return false;
    }
  }
  function openModal(): Element | null {
    for (const m of doc.querySelectorAll(MODAL)) if (isModal(m) && visibleRect(m)) return m;
    return null;
  }

  function isDisabled(el: Element): boolean {
    return (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
  }

  // documentElement.client* is the viewport in standards mode; in quirks mode it
  // is the html box, so cap it with the window size.
  const vw = Math.min(html.clientWidth, w.innerWidth);
  const vh = Math.min(html.clientHeight, w.innerHeight);
  const startX = w.scrollX;
  const startY = w.scrollY;
  function scrollTo(x: number, y: number): void {
    try {
      w.scrollTo({ left: x, top: y, behavior: 'instant' as ScrollBehavior });
    } catch (e) {
      w.scrollTo(x, y);
    }
  }

  const checks: Partial<Record<CheckName, () => Offender[]>> = {};

  // >>> check: unreachableOverflow
  // Sticks out of the viewport or a scroll container on a side nobody can scroll to.
  const AXES: Record<Axis, { lo: Side; hi: Side; scroll: 'scrollLeft' | 'scrollTop'; scale: 'sx' | 'sy' }> = {
    x: { lo: 'left', hi: 'right', scroll: 'scrollLeft', scale: 'sx' },
    y: { lo: 'top', hi: 'bottom', scroll: 'scrollTop', scale: 'sy' },
  };

  // Against the nearest scroll container on the axis: content before the side
  // it scrolls from is out of reach.
  function scrollerHit(r: Edges, box: El, axis: Axis): Hit | null {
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

  // The document never scrolls to negative positions, so start sides are out of reach. End sides are
  // out of reach inside a fixed box, or on x when the viewport clips (a clipped y is scrollLock's).
  function viewportHit(el: El, r: Edges, cc: Chain, axis: Axis): Hit | null {
    const A = AXES[axis];
    const size = axis === 'x' ? vw : vh;
    const startLo = axis === 'y' || !rootRtl;
    const start = startLo ? A.lo : A.hi;
    const end = startLo ? A.hi : A.lo;
    const outside: Side | '' = r[A.hi] <= tol ? A.lo : r[A.lo] >= size - tol ? A.hi : '';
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

  function axisHit(el: El, r: Edges, cc: Chain, axis: Axis): Hit | null {
    for (const entry of cc.chain) {
      if (!entry[axis]) continue;
      // Clipped by overflow:hidden: that is clippedContent's job.
      if (entry[axis] !== 'scroll') return null;
      return scrollerHit(r, entry.el, axis);
    }
    return viewportHit(el, r, cc, axis);
  }

  checks.unreachableOverflow = function () {
    const out: Offender[] = [];
    const reported = new Set<Element>();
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
  // Cut by an overflow:hidden/clip ancestor with no scroll container between, on a side where it paints.
  function paints(el: Element): boolean {
    const s = style(el);
    if (s.backgroundImage && s.backgroundImage !== 'none') return true;
    if (s.backgroundColor && !/rgba\(.*,\s*0\)$|transparent/.test(s.backgroundColor)) return true;
    if (parseFloat(s.borderTopWidth) || parseFloat(s.borderRightWidth) || parseFloat(s.borderBottomWidth) || parseFloat(s.borderLeftWidth)) {
      return true;
    }
    return !!(s.boxShadow && s.boxShadow !== 'none');
  }

  function textRects(node: Node): DOMRect[] {
    const range = doc.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects()).filter((q) => q.width > 0 && q.height > 0);
    range.detach && range.detach();
    return rects;
  }

  // Whether anything visible inside `el` lies in one of the cut regions.
  function contentIn(el: El, regions: Edges[]): boolean {
    if (paints(el) || REPLACED.test(el.tagName)) return true;
    const walker = doc.createTreeWalker(el, 1 | 4, {
      acceptNode: function (n: Node) {
        if (n.nodeType === 1) return hiddenBy(n as Element) || style(n as Element).display === 'none' ? 2 : 1;
        return 1;
      },
    });
    let seen = 0;
    for (let n = walker.nextNode() as El | null; n && seen < 5000; n = walker.nextNode() as El | null) {
      seen++;
      if (n.nodeType === 3) {
        if (!norm(n.nodeValue)) continue;
        if (style(n.parentElement!).visibility !== 'visible') continue;
        for (const q of textRects(n)) for (const g of regions) if (intersects(q, g)) return true;
      } else if ((n as unknown as SVGElement).ownerSVGElement) {
        continue;
      } else if (REPLACED.test(n.tagName) || paints(n)) {
        if (style(n).visibility !== 'visible') continue;
        const q = n.getBoundingClientRect();
        for (const g of regions) if (intersects(q, g)) return true;
      }
    }
    return false;
  }

  function isEllipsis(el: Element): string {
    const s = style(el);
    if (s.textOverflow === 'ellipsis') return 'text-overflow:ellipsis';
    const clamp = s.webkitLineClamp || (s as CSSStyleDeclaration & { lineClamp?: string }).lineClamp || s.getPropertyValue('-webkit-line-clamp');
    if (clamp && clamp !== 'none') return 'line-clamp:' + clamp;
    return '';
  }

  function hasFullText(el: El): boolean {
    const full = norm(el.textContent).toLowerCase();
    if (!full) return true;
    for (let n: Element | null = el; isElement(n) && n !== body; n = n.parentElement) {
      for (const attr of ['title', 'aria-label']) {
        const v = norm(n.getAttribute(attr)).toLowerCase();
        if (v && v.indexOf(full) !== -1) return true;
      }
    }
    return false;
  }

  function outsideCut(entry: ClipEntry, axis: Axis, side: Side, px: number, gap: number): Found {
    return { entry: entry, outside: true, axis: axis, gap: gap, cuts: [{ side: side, px: px }] };
  }

  // First cut per axis along the chain; a scroll container stops that axis since the content is reachable.
  function findCut(r: Edges, chain: ClipEntry[]): Found | null {
    let doneX = false;
    let doneY = false;
    for (const entry of chain) {
      if (doneX && doneY) break;
      const c = entryRect(entry);
      const cuts: Cut[] = [];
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

  function cutWords(cuts: Cut[]): string {
    cuts = cuts.slice().sort((a, b) => b.px - a.px);
    return cuts.map((c) => Math.round(c.px) + 'px on the ' + c.side).join(' and ');
  }

  function unionRect(rects: Edges[]): Rect | null {
    if (!rects.length) return null;
    const u: Rect = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity } as Rect;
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
    const out: Offender[] = [];
    const reported = new Set<Element>();

    function report(el: El, r: Rect, found: Found, isText: boolean, ellipsis: string) {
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
          if (!ell && !parkedOnPurpose(el, found.entry, found.axis!, found.gap!) && worthReporting(el, r)) {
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
        if (contentIn(el, found.cuts.map((c) => c.region!))) {
          report(el, r, found, false, '');
          return;
        }
      }

      // The element's own text, which can run past its box (nowrap, long
      // words) and is clipped by the element itself or by its ancestors.
      const texts: DOMRect[] = [];
      for (const n of el.childNodes) if (n.nodeType === 3 && norm(n.nodeValue)) texts.push.apply(texts, textRects(n));
      if (!texts.length) return;
      const t = unionRect(texts)!;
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
        const cuts: Cut[] = [];
        if (extraX > tol) cuts.push({ side: rootRtl ? 'left' : 'right', px: extraX });
        if (extraY > tol) cuts.push({ side: 'bottom', px: extraY });
        report(el, r, { entry: own, cuts: cuts }, true, ell);
        return;
      }
      const tf = findCut(t, clipChain(el, true).chain);
      if (!tf) return;
      const byEll = isEllipsis(tf.entry.el);
      if (tf.outside) {
        if (!byEll && !parkedOnPurpose(el, tf.entry, tf.axis!, tf.gap!)) report(el, r, tf, true, '');
        return;
      }
      if (byEll && allowEllipsisWithTitle && hasFullText(tf.entry.el)) return;
      report(el, r, tf, true, byEll);
    });
    return out;
  };
  // <<< check: clippedContent

  // >>> check: scrollLock
  // The document cannot scroll, content runs below the viewport and no modal is open: usually a leftover modal lock.
  checks.scrollLock = function () {
    const bs = style(body);
    let lock: { el: El; reason: string } | null = null;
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
  // A fixed or sticky box covers a control even when the control is scrolled into view.
  function stuckAncestor(el: Element): El | null {
    for (let n: Element | null = el; isElement(n) && n !== html; n = n.parentElement) {
      const p = style(n).position;
      if (p === 'fixed' || p === 'sticky') return n;
    }
    return null;
  }

  // scrollIntoView also scrolls overflow:hidden boxes, so save every scroll position and restore it after.
  function saveScrolls(): [Element, number, number][] {
    const saved: [Element, number, number][] = [];
    for (const el of doc.querySelectorAll('*')) {
      if (el === html || el === doc.scrollingElement) continue;
      if (el.scrollLeft || el.scrollTop || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) {
        saved.push([el, el.scrollLeft, el.scrollTop]);
      }
    }
    return saved;
  }

  function restoreScrolls(saved: [Element, number, number][]): void {
    for (const [el, x, y] of saved) {
      if (el.scrollLeft === x && el.scrollTop === y) continue;
      try {
        el.scrollTo({ left: x, top: y, behavior: 'instant' as ScrollBehavior });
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

  const PROBES: [number, number][] = [[1 / 2, 1 / 2]];
  for (const fy of [1 / 6, 1 / 2, 5 / 6]) for (const fx of [1 / 6, 1 / 2, 5 / 6]) if (fx !== 1 / 2 || fy !== 1 / 2) PROBES.push([fx, fy]);

  // The fixed or sticky box on top of `el` at a point, or null.
  function coverAt(el: Element, own: Element | null, x: number, y: number): El | null {
    const hit = doc.elementFromPoint(x, y);
    if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return null;
    const cover = stuckAncestor(hit);
    if (!cover || cover.contains(el) || isExcluded(cover)) return null;
    // Part of the same fixed or sticky box as the control.
    if (own && (own === cover || own.contains(cover))) return null;
    return cover;
  }

  // Height of the fixed and sticky boxes along the top and bottom edges of the viewport.
  function stuckExtent(): number {
    let top = 0;
    let bottom = 0;
    for (const el of doc.querySelectorAll('body *')) {
      const p = style(el).position;
      if ((p !== 'fixed' && p !== 'sticky') || isExcluded(el) || !visibleRect(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw / 2 || r.height >= vh / 2) continue;
      if (r.top <= tol) top = Math.max(top, r.bottom);
      else if (r.bottom >= vh - tol) bottom = Math.max(bottom, vh - r.top);
    }
    return top + bottom;
  }

  // Scrolls each end of a tall control as far clear of the bars as the page allows; the first end still covered is reported.
  function edgeCovered(el: El, own: Element | null): Offender | null {
    for (const end of ['start', 'end'] as const) {
      el.scrollIntoView({ block: end, inline: 'nearest', behavior: 'instant' as ScrollBehavior });
      let hit = coverAtEdge(el, own, end);
      if (!hit) continue;
      const r0 = el.getBoundingClientRect();
      const cr0 = hit.getBoundingClientRect();
      w.scrollBy({ top: end === 'start' ? r0.top - cr0.bottom : r0.bottom - cr0.top, behavior: 'instant' as ScrollBehavior });
      hit = coverAtEdge(el, own, end);
      if (!hit) continue;
      const r = el.getBoundingClientRect();
      const cr = hit.getBoundingClientRect();
      const px = Math.max(0, Math.min(r.bottom, cr.bottom) - Math.max(r.top, cr.top));
      const pos = style(hit).position;
      return offender('fixedOverlap', el, r, {
        dx: w.scrollX,
        dy: w.scrollY,
        culprit: culpritOf(hit, 'position:' + pos),
        px: px,
        side: end === 'start' ? 'top' : 'bottom',
        covered: 1,
        message:
          'its ' + (end === 'start' ? 'top' : 'bottom') + ' is covered ' + Math.round(px) + 'px by ' + shortName(hit) + ' (position:' + pos +
          ') at every scroll position',
      });
    }
    return null;
  }

  // The bar over a row of points just inside one end of the control, or null.
  function coverAtEdge(el: Element, own: Element | null, end: 'start' | 'end'): El | null {
    const r = el.getBoundingClientRect();
    const y = end === 'start' ? r.top + 2 : r.bottom - 2;
    if (y < 0 || y >= vh) return null;
    for (const fx of [1 / 2, 1 / 6, 5 / 6]) {
      const x = r.left + r.width * fx;
      if (x < 0 || x >= vw) continue;
      const c = coverAt(el, own, x, y);
      if (c) return c;
    }
    return null;
  }

  function probeFixedOverlap(): Offender[] {
    const out: Offender[] = [];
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
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
      } catch (e) {
        el.scrollIntoView();
      }
      const own = stuckAncestor(el);
      // Too tall to sit clear of the bars at once: report it only when one of its ends cannot scroll out from under a bar.
      if (el.getBoundingClientRect().height > vh - stuckExtent()) {
        const hit = edgeCovered(el, own);
        if (hit) out.push(hit);
        return;
      }
      const r = el.getBoundingClientRect();
      // A 3x3 grid of points inset from the edges, centre first: a bar over
      // the lower third of a tall button misses the centre.
      let probes = 0;
      let covered = 0;
      let cover: El | null = null;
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
  // Small controls on touch or narrow viewports. Exempt: inline links in prose, WCAG 2.5.8 spacing, and
  // small targets inside a larger one.
  function isTouch(): boolean {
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
  const proseCache = new Map<Element, boolean>();
  function hasProse(block: Element): boolean {
    if (proseCache.has(block)) return proseCache.get(block)!;
    let text = block.textContent!;
    for (const t of block.querySelectorAll(INTERACTIVE)) {
      const tt = t.textContent;
      if (tt) text = text.split(tt).join(' ');
    }
    const v = /[\p{L}\p{N}]{2,}/u.test(text);
    proseCache.set(block, v);
    return v;
  }

  function inlineInText(el: Element): boolean {
    const s = style(el);
    if (s.display !== 'inline') return false;
    let block = el.parentElement;
    while (block && /^inline|contents/.test(style(block).display) && block !== body) block = block.parentElement;
    if (!block) return false;
    return hasProse(block);
  }

  function targetRect(el: El, r: Rect): Rect {
    if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test((el as HTMLInputElement).type)) {
      const label = el.closest('label') || (el.id ? doc.querySelector('label[for="' + esc(el.id) + '"]') : null);
      const lr = label && visibleRect(label);
      if (lr) return unionRect([r, lr])!;
    }
    return r;
  }

  function circleHitsRect(cx: number, cy: number, rad: number, q: Edges): boolean {
    const nx = Math.max(q.left, Math.min(cx, q.right));
    const ny = Math.max(q.top, Math.min(cy, q.bottom));
    const dx = cx - nx;
    const dy = cy - ny;
    return dx * dx + dy * dy < (rad - tol) * (rad - tol);
  }

  checks.tapTargets = function () {
    const out: Offender[] = [];
    if (!isTouch()) return out;
    const targets: Target[] = [];
    each(function (el, r) {
      if (!isInteractive(el) || isDisabled(el)) return;
      if (parkedOutOfSight(el, r)) return;
      targets.push({ el: el, r: targetRect(el, r) });
    });
    const small = (t: Target) => t.r.width < minTap.width - 0.5 || t.r.height < minTap.height - 0.5;
    const rad = Math.min(minTap.width, minTap.height) / 2;
    const spacing = opts.tapSpacing !== false;

    // Big targets by element, for the small-inside-a-larger-one exemption.
    const big = new Set<Element>();
    for (const t of targets) {
      t.small = small(t);
      if (!t.small) big.add(t.el);
    }
    function insideBig(el: Element): boolean {
      for (let n = el.parentElement; n; n = n.parentElement) if (big.has(n)) return true;
      return false;
    }

    // Buckets one diameter wide, so only neighbouring buckets can crowd a centre. Small targets go in by
    // centre, big ones in every bucket their box touches.
    const cell = Math.max(2 * rad, 8);
    const grid = new Map<string, Target[]>();
    function cellsOf(left: number, top: number, right: number, bottom: number, fn: (key: string) => void): void {
      for (let i = Math.floor(left / cell); i <= Math.floor(right / cell); i++) {
        for (let j = Math.floor(top / cell); j <= Math.floor(bottom / cell); j++) fn(i + ',' + j);
      }
    }
    if (spacing) {
      for (const t of targets) {
        t.cx = t.r.left + t.r.width / 2;
        t.cy = t.r.top + t.r.height / 2;
        const add = (k: string) => {
          let b = grid.get(k);
          if (!b) grid.set(k, (b = []));
          b.push(t);
        };
        if (t.small) cellsOf(t.cx, t.cy, t.cx, t.cy, add);
        else cellsOf(t.r.left, t.r.top, t.r.right, t.r.bottom, add);
      }
    }

    function crowds(t: Target, o: Target): boolean {
      if (o === t || o.el.contains(t.el) || t.el.contains(o.el)) return false;
      if (o.small) return Math.hypot(t.cx! - o.cx!, t.cy! - o.cy!) < 2 * rad - tol;
      return circleHitsRect(t.cx!, t.cy!, rad, o.r);
    }

    function crowded(t: Target): boolean {
      const seen = new Set<Target>();
      let found = false;
      cellsOf(t.cx! - 2 * rad, t.cy! - 2 * rad, t.cx! + 2 * rad, t.cy! + 2 * rad, (k) => {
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

  const names: string[] = opts.checks ? ([] as string[]).concat(opts.checks) : ORDER.filter((n) => checks[n]);
  // An empty list would pass every page without checking anything.
  if (!names.length) throw new Error('layout-guards: checks is empty. Known: ' + Object.keys(checks).join(', '));
  for (const n of names) {
    if (!checks[n as CheckName]) throw new Error('layout-guards: unknown check "' + n + '". Known: ' + Object.keys(checks).join(', '));
  }

  const result: LayoutResults = {};
  try {
    for (const n of ORDER) {
      if (names.indexOf(n) === -1) continue;
      scrollTo(0, 0);
      result[n] = checks[n]!();
    }
  } finally {
    scrollTo(startX, startY);
  }
  return result;
}


