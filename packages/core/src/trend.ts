// Naming the buckets of a day / week / month report, and saying how one compares with the one before.
// The server sends each bucket as the date its first IST day falls on ("2026-12-22").

export type TrendGroup = 'day' | 'week' | 'month';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** What one bucket is called: din, hafta, mahina. */
export const groupName: Record<TrendGroup, string> = { day: 'din', week: 'hafta', month: 'mahina' };
/** The same word where "per/each" reads better: "roz ka average", "hafte ke hisaab se". */
export const groupOf: Record<TrendGroup, string> = { day: 'din', week: 'hafte', month: 'mahine' };

/**
 * A bucket written out: "24 Dec", "22–28 Dec", "Dec 26". Read from the text, never through a Date,
 * so a phone set to another timezone still shows the day the shop actually had.
 */
export function bucketLabel(bucket: string, group: TrendGroup): string {
  const [y, m, d] = bucket.split('-').map(Number) as [number, number, number];
  if (!y || !m || !d) return bucket;
  if (group === 'month') return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
  if (group === 'day') return `${d} ${MONTHS[m - 1]}`;
  const end = new Date(Date.UTC(y, m - 1, d + 6)); // the week's last day
  const [em, ed] = [end.getUTCMonth() + 1, end.getUTCDate()];
  return em === m ? `${d}–${ed} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]}–${ed} ${MONTHS[em - 1]}`;
}

/** The short form that fits under a bar. */
export function shortBucketLabel(bucket: string, group: TrendGroup): string {
  const [, m, d] = bucket.split('-').map(Number) as [number, number, number];
  if (!m || !d) return bucket;
  return group === 'month' ? MONTHS[m - 1]! : group === 'week' ? `${d}/${m}` : String(d);
}

/**
 * A change in basis points as a percentage to show: "+12%", "−8%", "0%".
 * Null in means there was nothing to compare against, and null comes back out: that is not "no change".
 */
export function changeText(bp: number | null | undefined): string | null {
  if (bp === null || bp === undefined) return null;
  const pct = Math.round(bp / 100);
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`;
}

/** The same change said aloud, where a minus sign would not be heard. */
export function changeSpoken(bp: number | null | undefined): string | null {
  if (bp === null || bp === undefined) return null;
  const pct = Math.round(bp / 100);
  return pct === 0 ? 'utni hi' : `${Math.abs(pct)} percent ${pct > 0 ? 'zyada' : 'kam'}`;
}
