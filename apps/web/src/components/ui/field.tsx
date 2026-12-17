import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const control =
  'w-full min-h-[44px] rounded-[var(--radius-input)] border border-line bg-surface px-3 text-ink placeholder:text-muted/70 transition-colors focus:border-primary aria-[invalid=true]:border-danger disabled:bg-bg disabled:text-muted';

interface FieldProps {
  label: ReactNode;
  error?: string;
  className?: string;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}

export function Field({ label, error, className, children }: FieldProps) {
  const id = useId();
  const errId = error ? `${id}-err` : undefined;
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children(id, errId)}
      {error ? (
        <p id={errId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(control, className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cn(control, 'pe-8', className)} {...rest}>
      {children}
    </select>
  );
});

export function Checkbox({ label, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className="tap flex cursor-pointer items-center gap-3 rounded-[var(--radius-input)] px-1">
      <input type="checkbox" className="size-5 accent-[var(--color-primary)]" {...rest} />
      <span className="text-[0.9375rem]">{label}</span>
    </label>
  );
}
