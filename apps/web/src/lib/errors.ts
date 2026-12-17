import type { TFunction } from 'i18next';
import { ApiError } from './api';

/** Short, user-facing message for an API error. */
export function errorText(t: TFunction, e: unknown, duplicate = 'errors.duplicateRef'): string {
  if (!(e instanceof ApiError)) return t('common.error');
  if (e.code === 'network') return t('common.networkError');
  const known = ['insufficient_stock', 'insufficient_funds', 'insufficient_consignment', 'supplier_required', 'price_override', 'no_session', 'reason_required', 'escalation', 'role_kind', 'stale', 'read_only', 'unit_in_use', 'balance_not_zero', 'pending_payments', 'session_open', 'stock_left', 'last_factory'];
  if (known.includes(e.code)) return t(`errors.${e.code}`);
  if (e.code === 'duplicate') return t(duplicate);
  if (e.status === 403) return t('errors.forbidden');
  return t('errors.format');
}
