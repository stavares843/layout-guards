'use strict';

const CHECKS = ['unreachableOverflow', 'clippedContent', 'scrollLock', 'fixedOverlap', 'tapTargets'];

/** All offenders of a result, in check order. */
function offendersOf(results) {
  const out = [];
  if (!results) return out;
  const names = CHECKS.filter((n) => results[n]).concat(Object.keys(results).filter((n) => CHECKS.indexOf(n) === -1));
  for (const n of names) for (const o of results[n] || []) out.push(Object.assign({ check: n }, o));
  return out;
}

function countOffenders(results) {
  return offendersOf(results).length;
}

/**
 * A readable report, one line per offender:
 *
 *   /settings @ 375px
 *     ✗ clippedContent  table.billing-history  cut 212px on the right by div.card (overflow:hidden), no scroll path
 */
function formatReport(results, meta) {
  const m = meta || {};
  const where = m.path || m.url || 'page';
  const header = m.width ? where + ' @ ' + m.width + 'px' : where;
  const all = offendersOf(results);
  if (!all.length) return header + '\n  no layout offenders';
  const pad = Math.max.apply(null, all.map((o) => o.check.length)) + 2;
  const lines = [header];
  for (const o of all) {
    lines.push('  ✗ ' + o.check.padEnd(pad) + o.label + '  ' + o.message);
    if (m.verbose) lines.push('      at ' + o.selector);
  }
  return lines.join('\n');
}

module.exports = { CHECKS, offendersOf, countOffenders, formatReport };
