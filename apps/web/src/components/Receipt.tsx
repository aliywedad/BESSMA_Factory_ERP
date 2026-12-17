import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';

/** Shown after a successful post: what happened, then the next useful action. */
export function Receipt({ title, lines, actions }: { title: ReactNode; lines: { label: ReactNode; value: ReactNode }[]; actions: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center">
      <CheckCircle2 className="size-12 text-success" aria-hidden />
      <h2 className="text-lg font-semibold" role="status">
        {title}
      </h2>
      <dl className="grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 rounded-[var(--radius-card)] border border-line bg-surface p-3 text-start text-sm">
        {lines.map((l, i) => (
          <div key={i} className="contents">
            <dt className="text-muted">{l.label}</dt>
            <dd className="num text-end font-medium">{l.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex w-full max-w-sm flex-col gap-2">{actions}</div>
    </div>
  );
}
