import type { CheckName, LayoutResults, Offender } from './core';

export interface ReportMeta {
  path?: string;
  url?: string;
  width?: number;
  /** Add each offender's selector path on its own line. */
  verbose?: boolean;
}

export const CHECKS: CheckName[] = ['unreachableOverflow', 'clippedContent', 'scrollLock', 'fixedOverlap', 'tapTargets'];

/** All offenders of a result, in check order. */
export function offendersOf(results: LayoutResults): Offender[] {
  const out: Offender[] = [];
  if (!results) return out;
  const byName = results as Record<string, Offender[] | undefined>;
  const names = (CHECKS as string[])
    .filter((n) => byName[n])
    .concat(Object.keys(results).filter((n) => (CHECKS as string[]).indexOf(n) === -1));
  for (const n of names) for (const o of byName[n] || []) out.push(Object.assign({ check: n as CheckName }, o));
  return out;
}

export function countOffenders(results: LayoutResults): number {
  return offendersOf(results).length;
}

/** One line per offender under a `/path @ 375px` header. */
export function formatReport(results: LayoutResults, meta?: ReportMeta): string {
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
