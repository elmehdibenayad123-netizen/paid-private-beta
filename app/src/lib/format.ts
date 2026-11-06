import type { Mode } from './types.ts';

// Asia/Dubai is UTC+4 with no daylight saving, so a fixed offset is exact and
// does not depend on the device's time zone or Intl time-zone data.
const DUBAI_OFFSET_MS = 4 * 3_600_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Integer fils → "AED 1,234.50". */
export function aed(fils: number): string {
  const sign = fils < 0 ? '-' : '';
  const abs = Math.abs(fils), whole = Math.floor(abs / 100), part = String(abs % 100).padStart(2, '0');
  return `${sign}AED ${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${part}`;
}
/** "330", "330.5", "1,330.50" → fils, or null when not a valid positive amount. */
export function parseAed(input: string): number | null {
  // Commas are accepted only as correct thousands groups ("1,330.50"); "12,50" or "1,2,3" are rejected, not guessed.
  const m = input.trim().match(/^(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const whole = m[1].replace(/,/g, '');
  if (whole.length > 7) return null;
  const fils = Number(whole) * 100 + Number((m[2] || '').padEnd(2, '0'));
  return fils > 0 && fils <= 999_999_999 ? fils : null;
}
function dubaiParts(iso: string) {
  const d = new Date(Date.parse(iso) + DUBAI_OFFSET_MS);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), day: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}
const clock = (h: number, mi: number) => `${((h + 11) % 12) + 1}:${String(mi).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
/** "Sat 9 Nov, 2:30 pm" in Abu Dhabi time. */
export function dubaiDateTime(iso: string): string {
  const p = dubaiParts(iso);
  return `${DAYS[p.wd]} ${p.day} ${MONTHS[p.mo]}, ${clock(p.h, p.mi)}`;
}
export function dubaiDate(iso: string): string { const p = dubaiParts(iso); return `${p.day} ${MONTHS[p.mo]} ${p.y}`; }
/** Short relative label for lists: "just now", "5 min ago", "3 h ago", else a date. */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return dubaiDate(iso);
}
/** End of the given number of days from now, at 23:59:59.000 Abu Dhabi time, as UTC ISO. */
export function endOfDubaiDayIn(days: number, now = Date.now()): string {
  const local = new Date(now + DUBAI_OFFSET_MS);
  const end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, 23, 59, 59, 0) - DUBAI_OFFSET_MS;
  return new Date(end).toISOString();
}
/**
 * Quick arrangement choices resolved to explicit Abu Dhabi calendar dates at the
 * moment of choosing, so the saved text keeps its meaning when read later.
 * UAE weekend is Saturday–Sunday; on a weekend day "This weekend" starts today.
 */
export function windowChoices(now = Date.now()): { label: string; value: string }[] {
  const local = new Date(now + DUBAI_OFFSET_MS);
  const day = (offset: number) => {
    const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + offset));
    return { text: `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`, wd: d.getUTCDay() };
  };
  const tomorrow = day(1).text;
  const wd = local.getUTCDay();
  const toSat = wd === 6 ? 0 : wd === 0 ? -1 : 6 - wd;
  const sat = day(toSat), sun = day(toSat + 1);
  const weekend = wd === 0 ? `${day(0).text} (Abu Dhabi)` : `${sat.text} – ${sun.text} (Abu Dhabi)`;
  return [
    { label: 'Tomorrow morning', value: `${tomorrow}, 9:00 am – 12:00 pm (Abu Dhabi)` },
    { label: 'Tomorrow afternoon', value: `${tomorrow}, 1:00 pm – 5:00 pm (Abu Dhabi)` },
    { label: wd === 0 ? 'Today (weekend)' : 'This weekend', value: weekend },
  ];
}
export const MODE_LABEL: Record<Mode, string> = { customer_location: 'At your place', provider_location: 'At their location', remote: 'Remote' };
export function coverage(mode: Mode, areas: string[]): string {
  if (mode === 'remote') return 'Remote · anywhere';
  if (!areas.length) return MODE_LABEL[mode];
  return `${MODE_LABEL[mode]} · ${areas[0]}${areas.length > 1 ? ` +${areas.length - 1}` : ''}`;
}
