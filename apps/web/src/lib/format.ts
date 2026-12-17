import i18n from './i18n';

/** Western digits in both languages; Arabic month names in ar. */
const tag = () => (i18n.language === 'ar' ? 'ar-u-nu-latn' : 'fr-FR');

export function fmtNumber(v: string | number, dp = 0) {
  return new Intl.NumberFormat(tag(), { minimumFractionDigits: dp, maximumFractionDigits: dp }).format(Number(v));
}
export function fmtMoney(v: string | number) {
  return `${fmtNumber(v, 2)} MRU`;
}
export function fmtDateTime(v: string | Date) {
  return new Intl.DateTimeFormat(tag(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nouakchott' }).format(new Date(v));
}
export function fmtDate(v: string | Date) {
  return new Intl.DateTimeFormat(tag(), { dateStyle: 'medium', timeZone: 'Africa/Nouakchott' }).format(new Date(v));
}
/** For <input type="datetime-local"> (local time, no seconds). */
export function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v: string) {
  return v ? new Date(v).toISOString() : '';
}

export function fmtList(items: string[]) {
  return items.join(i18n.language === 'ar' ? '، ' : ', ');
}

/** Quantity: up to 3 decimals, no trailing zeros. */
export function fmtQty(v: string | number) {
  return new Intl.NumberFormat(tag(), { maximumFractionDigits: 3 }).format(Number(v));
}
