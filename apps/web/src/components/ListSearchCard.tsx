import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { fmtDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import type { RangePreset, useListParams } from '../lib/useList';

interface Props {
  list: ReturnType<typeof useListParams>;
  /** Show the date window controls (transactional lists). */
  dates?: boolean;
  /** Effective range reported by the server. */
  range?: { from: string | null; to: string | null; all: boolean } | null;
  /** Number of active extra filters, for the collapsed summary. */
  activeFilters?: number;
  children?: ReactNode;
  total?: number;
  /** More pages exist beyond `total`. */
  more?: boolean;
  /** date window only (dashboards) */
  noSearch?: boolean;
}

const PRESETS: Exclude<RangePreset, 'custom'>[] = ['h24', 'd7', 'd30', 'all'];

export function ListSearchCard({ list, dates, range, activeFilters = 0, children, total, more, noSearch }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const [text, setText] = useState(list.q);
  const first = useRef(true);

  // debounce typing into the URL (server-side search)
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = setTimeout(() => list.update({ q: text.trim() || null }), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const dateActive = dates && list.preset !== 'h24';
  const count = activeFilters + (dateActive ? 1 : 0);
  const rangeText = range && !range.all && range.from && range.to ? `${fmtDateTime(range.from)} – ${fmtDateTime(range.to)}` : null;

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface">
      <div className="flex items-center gap-2 p-2">
        {noSearch ? (
          <p className="num min-w-0 flex-1 truncate px-1 text-sm">
            <span className="text-muted">{t('range.label')}: </span>
            {list.preset === 'custom' ? rangeText : t(`range.${list.preset}`)}
          </p>
        ) : (
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={t('common.search')}
            placeholder={t('common.search')}
            className="min-h-[44px] w-full rounded-[var(--radius-input)] border border-line bg-bg ps-9 pe-9 focus:border-primary focus:bg-surface"
          />
          {text ? (
            <button
              type="button"
              onClick={() => setText('')}
              className="absolute end-0 top-1/2 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center text-muted"
              aria-label={t('common.reset')}
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
        )}
        {dates || children ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={t('common.filters')}
            className={cn(
              'tap inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-input)] border px-3 text-sm font-medium',
              count ? 'border-primary bg-primary-pale text-primary' : 'border-line text-ink hover:bg-bg',
            )}
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            <span className="hidden sm:inline">{t('common.filters')}</span>
            {count ? <span className="num rounded-full bg-primary px-1.5 text-xs text-white">{count}</span> : null}
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        ) : null}
      </div>

      {!open && !noSearch && (dates || total !== undefined) ? (
        <p className="num flex flex-wrap gap-x-2 px-3 pb-2 text-xs text-muted">
          {dates ? <span>{list.preset === 'custom' ? rangeText : t(`range.${list.preset}`)}</span> : null}
          {total !== undefined ? <span>{dates ? '· ' : ''}{more ? t('common.showingMore', { count: total }) : t('common.showing', { count: total })}</span> : null}
        </p>
      ) : null}

      {open ? (
        <div className="flex flex-col gap-3 border-t border-line p-3">
          {dates ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t('range.label')}</legend>
              <div className="grid grid-cols-4 gap-1 rounded-[var(--radius-input)] bg-bg p-1" role="group">
                {PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={list.preset === p}
                    onClick={() => list.setPreset(p)}
                    className={cn(
                      'min-h-10 cursor-pointer rounded-md px-1 text-sm whitespace-nowrap',
                      list.preset === p ? 'bg-surface font-semibold text-primary shadow-sm' : 'text-muted hover:text-ink',
                    )}
                  >
                    {t(`range.${p}`)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium">{t('common.from')}</span>
                  <input
                    type="datetime-local"
                    className="num min-h-[44px] rounded-[var(--radius-input)] border border-line bg-surface px-3"
                    value={toLocalInput(list.all ? null : (list.from ?? range?.from ?? null))}
                    onChange={(e) => list.update({ from: fromLocalInput(e.target.value) || null, to: list.to ?? range?.to ?? null, all: null, p: 'custom' })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium">{t('common.to')}</span>
                  <input
                    type="datetime-local"
                    className="num min-h-[44px] rounded-[var(--radius-input)] border border-line bg-surface px-3"
                    value={toLocalInput(list.all ? null : (list.to ?? range?.to ?? null))}
                    onChange={(e) => list.update({ to: fromLocalInput(e.target.value) || null, from: list.from ?? range?.from ?? null, all: null, p: 'custom' })}
                  />
                </label>
              </div>
            </fieldset>
          ) : null}
          {children}
          {count ? (
            <button type="button" onClick={() => { setText(''); list.reset(); }} className="tap cursor-pointer self-start text-sm font-medium text-primary">
              {t('common.reset')}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
