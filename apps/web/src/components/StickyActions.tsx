import type { ReactNode } from 'react';

/** Sticky action bar above the mobile bottom bar (and the safe area); plain footer on desktop. */
export function StickyActions({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="h-24 lg:h-4" aria-hidden />
      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t border-line bg-surface/95 px-3 py-2 backdrop-blur lg:static lg:mt-2 lg:rounded-[var(--radius-card)] lg:border lg:px-4">
        <div className="mx-auto flex max-w-6xl flex-col gap-1">{children}</div>
      </div>
    </>
  );
}
