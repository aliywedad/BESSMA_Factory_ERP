import { Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';

const clean = (v: string, dp: number) => {
  let s = v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.').replace(/[^\d.]/g, '');
  const [i, ...rest] = s.split('.');
  s = rest.length ? `${i}.${rest.join('').slice(0, dp)}` : i!;
  return dp === 0 ? s.replace('.', '') : s;
};

interface Props {
  value: string;
  onChange: (v: string) => void;
  dp?: number;
  max?: number;
  id?: string;
  label?: string;
  invalid?: boolean;
  className?: string;
  /** big +/- buttons for drivers */
  stepper?: boolean;
  describedBy?: string;
  placeholder?: string;
}

/** Decimal input: numeric keyboard, Western digits (Arabic-Indic typed digits are converted), LTR in both directions. */
export function NumberInput({ value, onChange, dp = 2, max, id, label, invalid, className, stepper, describedBy, placeholder = '0' }: Props) {
  const { t } = useTranslation();
  const n = Number(value || 0);
  const over = max !== undefined && n > max;
  const input = (
    <input
      id={id}
      aria-label={label}
      aria-invalid={invalid || over || undefined}
      aria-describedby={describedBy}
      dir="ltr"
      inputMode={dp === 0 ? 'numeric' : 'decimal'}
      autoComplete="off"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(clean(e.target.value, dp))}
      onFocus={(e) => e.target.select()}
      className={cn(
        'num min-h-[44px] w-full min-w-0 rounded-[var(--radius-input)] border border-line bg-surface px-3 text-center focus:border-primary aria-[invalid=true]:border-danger aria-[invalid=true]:bg-danger-pale',
        stepper && 'rounded-none border-x-0 text-lg font-semibold',
        className,
      )}
    />
  );
  if (!stepper) return input;
  const step = (d: number) => onChange(String(Math.max(0, max !== undefined ? Math.min(max, n + d) : n + d)));
  return (
    <div className="flex min-w-0 items-stretch" dir="ltr">
      <button type="button" onClick={() => step(-1)} disabled={n <= 0} aria-label={`${label ?? ''} −1`} className="tap flex w-11 shrink-0 cursor-pointer items-center justify-center rounded-s-[var(--radius-input)] border border-line bg-bg disabled:opacity-40">
        <Minus className="size-5" aria-hidden />
      </button>
      {input}
      <button type="button" onClick={() => step(1)} disabled={max !== undefined && n >= max} aria-label={`${label ?? ''} +1 ${t('common.qty')}`} className="tap flex w-11 shrink-0 cursor-pointer items-center justify-center rounded-e-[var(--radius-input)] border border-line bg-bg disabled:opacity-40">
        <Plus className="size-5" aria-hidden />
      </button>
    </div>
  );
}
