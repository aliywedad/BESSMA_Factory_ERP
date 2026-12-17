import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '../../lib/cn';

export function Metric({ label, value, sub, to, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; to?: string; tone?: 'danger' | 'warning' | 'success' }) {
  const body = (
    <>
      <div className="text-sm text-muted">{label}</div>
      <div className={cn('num mt-0.5 text-[1.375rem] leading-tight font-bold sm:text-[1.625rem]', tone === 'danger' && 'text-danger', tone === 'success' && 'text-success', tone === 'warning' && 'text-warning')}>{value}</div>
      {sub ? <div className="num mt-0.5 text-xs text-muted">{sub}</div> : null}
    </>
  );
  const cls = 'block min-w-0 rounded-[var(--radius-card)] border border-line bg-surface p-3';
  return to ? (
    <Link to={to} className={cn(cls, 'hover:border-primary')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Section({ title, action, children, className }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-2', className)}>
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
