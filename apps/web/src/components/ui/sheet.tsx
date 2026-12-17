import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';

interface SheetProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** nav: compact bottom sheet. form: full-height on phones, side panel on desktop. */
  kind?: 'nav' | 'form';
}

export function Sheet({ open, onOpenChange, title, children, footer, kind = 'form' }: SheetProps) {
  const { t } = useTranslation();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade-in fixed inset-0 z-40 bg-ink/40" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            'animate-sheet-in fixed inset-x-0 bottom-0 z-50 flex flex-col bg-surface shadow-[0_-4px_24px_rgba(23,37,43,0.12)] outline-none',
            'rounded-t-[var(--radius-dialog)]',
            kind === 'nav' ? 'max-h-[85dvh]' : 'h-[100dvh] rounded-none sm:h-auto sm:max-h-[92dvh] sm:rounded-t-[var(--radius-dialog)]',
            kind === 'form' && 'lg:inset-y-0 lg:end-0 lg:start-auto lg:h-full lg:max-h-none lg:w-[480px] lg:rounded-none lg:border-s lg:border-line',
          )}
        >
          {kind === 'nav' ? <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line" aria-hidden /> : null}
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="tap -me-2 inline-flex cursor-pointer items-center justify-center rounded-full text-muted hover:bg-bg" aria-label={t('common.close')}>
                <X className="size-5" aria-hidden />
              </button>
            </Dialog.Close>
          </div>
          <div className={cn('flex-1 overflow-y-auto overscroll-contain px-4 py-4', !footer && 'pb-safe')}>{children}</div>
          {footer ? <div className="pb-safe border-t border-line bg-surface px-4 pt-3 [&>*]:mb-3">{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
