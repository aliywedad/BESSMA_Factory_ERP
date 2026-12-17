import { cn } from '../../lib/cn';

/** Single-choice chips, scroll sideways inside their own row (never the page). */
export function Chips<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0 [scrollbar-width:none]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap',
            value === o.value ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-ink',
          )}
        >
          {o.label}
          {o.count !== undefined ? <span className={cn('num rounded-full px-1.5 text-xs', value === o.value ? 'bg-white/20' : 'bg-bg')}>{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
