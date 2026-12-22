const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One date format for every stamp type: 02-Dec-2026, with the time after it where the stamp has one (02-Dec-2026 09:32 PM).
 * Haryana and Kerala print day/month/year, which Excel may read the wrong way round. Anything unexpected stays as printed.
 */
export function plainDate(printed: string): string {
  const m = /^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(:\d{2})?\s*([AaPp][Mm])?)?$/.exec(printed.trim());
  if (!m) return printed;
  const [, day, mon, year, hh, mm, ss = '', half] = m;
  const month = /^\d/.test(mon) ? MONTHS[Number(mon) - 1] : MONTHS.find((x) => x.toLowerCase() === mon.toLowerCase());
  if (!month || !Number(day) || Number(day) > 31) return printed;
  const date = `${day.padStart(2, '0')}-${month}-${year}`;
  if (!hh) return date;
  const h = Number(hh), h12 = half ? h : h % 12 || 12;
  return `${date} ${String(h12).padStart(2, '0')}:${mm}${ss} ${(half ?? (h < 12 ? 'AM' : 'PM')).toUpperCase()}`;
}
