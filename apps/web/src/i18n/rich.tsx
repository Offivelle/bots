import { Fragment, type ReactNode } from 'react';
import { t } from './index.ts';

/**
 * A whole sentence whose parts are elements, translated as one (never in pieces):
 *   tr('Run {cmd} in Terminal.', { cmd: <code>codex login</code> })
 */
export function tr(text: string, parts: Record<string, ReactNode>): ReactNode {
  const s = t(text);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of s.matchAll(/\{(\w+)\}/g)) {
    out.push(s.slice(last, m.index));
    const name = m[1] ?? '';
    out.push(<Fragment key={i++}>{name in parts ? parts[name] : m[0]}</Fragment>);
    last = (m.index ?? 0) + m[0].length;
  }
  out.push(s.slice(last));
  return out;
}
