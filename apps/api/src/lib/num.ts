import { z } from 'zod';
/** Decimal inputs arrive as strings (or numbers) and are never parsed to floats for posting. */
export const qtyIn = z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().regex(/^\d+(\.\d{1,6})?$/, 'qty'));
export const moneyIn = z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'money'));
export const priceIn = z.union([z.string(), z.number()]).transform(String).pipe(z.string().trim().regex(/^\d+(\.\d{1,8})?$/, 'price'));
export const dateIn = z.iso.date();
