import type { ReactElement } from 'react';
import { useLoopSpan } from './loop-span.ts';

/** The looped stretch, as a band on the timeline's track. */
export function LoopSpanBand({ total }: { total: number }): ReactElement | null {
  const span = useLoopSpan((s) => s.span);
  if (span === null || total <= 0) return null;
  const at = (t: number): number => (Math.min(Math.max(t, 0), total) / total) * 100;
  return (
    <div
      aria-hidden="true"
      data-loop-span=""
      className="pointer-events-none absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-chrome-accent/35"
      style={{ left: `${at(span.from)}%`, width: `${at(span.to) - at(span.from)}%` }}
    />
  );
}
