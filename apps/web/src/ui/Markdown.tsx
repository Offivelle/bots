import { lazy, Suspense } from 'react';

const Rendered = lazy(() => import('./MarkdownRendered.tsx'));

/** Markdown with tables and checklists (GFM); the renderer loads the first time it is needed. */
export function Markdown({ children }: { children: string }) {
  return (
    <Suspense fallback={<p className="md-plain">{children}</p>}>
      <Rendered>{children}</Rendered>
    </Suspense>
  );
}
