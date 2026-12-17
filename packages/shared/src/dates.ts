export const BUSINESS_TZ = 'Africa/Nouakchott';
export const DEFAULT_RANGE_HOURS = 24;

export interface DateRange {
  from: string | null;
  to: string | null;
  all: boolean;
}

/** Default list window: the last 24 hours, ending now. */
export function defaultRange(now = new Date()): { from: string; to: string } {
  return {
    from: new Date(now.getTime() - DEFAULT_RANGE_HOURS * 3600_000).toISOString(),
    to: now.toISOString(),
  };
}

/** Business date (YYYY-MM-DD) in the company timezone. */
export function businessDate(d = new Date(), tz = BUSINESS_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
