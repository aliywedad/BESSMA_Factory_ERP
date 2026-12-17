import type { ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, Circle, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const tones: Record<Tone, { cls: string; icon: LucideIcon }> = {
  success: { cls: 'bg-success-pale text-success', icon: CheckCircle2 },
  warning: { cls: 'bg-warning-pale text-warning', icon: AlertTriangle },
  danger: { cls: 'bg-danger-pale text-danger', icon: XCircle },
  info: { cls: 'bg-info-pale text-info', icon: Info },
  neutral: { cls: 'bg-bg text-muted border border-line', icon: Circle },
};

/** Status is always icon + text, never color alone. */
export function StatusLabel({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  const { cls, icon: Icon } = tones[tone];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', cls, className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden strokeWidth={2} />
      {children}
    </span>
  );
}
