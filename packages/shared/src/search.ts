/**
 * Normalise text for search. Must stay identical to SQL function norm_search()
 * in db/migrations/0001_foundation.sql.
 */
export function normSearch(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[ً-ٰٟـ]/g, '') // Arabic diacritics + tatweel
    .replace(/[̀-ͯ]/g, '') // Latin accents
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
