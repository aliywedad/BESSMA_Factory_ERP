import type { TFunction } from 'i18next';
import { ApiError } from './api';

/** Short, user-facing message for an API error. */
export function errorText(t: TFunction, e: unknown): string {
  if (!(e instanceof ApiError)) return t('common.error');
  if (e.code === 'network') return t('common.networkError');
  const known = ['insufficient_stock', 'insufficient_funds', 'insufficient_consignment', 'supplier_required', 'price_override', 'no_session', 'reason_required', 'escalation', 'role_kind', 'stale', 'read_only'];
  if (known.includes(e.code)) return t(`errors.${e.code}`);
  if (e.code === 'duplicate') return t('errors.duplicateRef');
  if (e.status === 403) return t('errors.forbidden');
  return t('errors.format');
}
