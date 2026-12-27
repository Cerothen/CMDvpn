/** The one place that turns numbers and times into words. */
const locale = navigator.language;
const whole = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export const dateTime = (t: number) => whole.format(t);
export const time = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? clock.format(t) : whole.format(t));

/** Recent times are relative, older ones a date. */
export function ago(t: number, never = 'Never') {
  if (!t) return never;
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return relative.format(-Math.floor(s / 60), 'minute');
  if (s < 86400) return relative.format(-Math.floor(s / 3600), 'hour');
  return dateTime(t);
}
export function size(bytes: number) {
  let n = bytes, i = 0;
  while (n >= 1000 && i < 4) { n /= 1000; i++; }
  return `${n.toLocaleString(locale, { maximumFractionDigits: i && n < 100 ? 1 : 0 })} ${['B', 'kB', 'MB', 'GB', 'TB'][i]}`;
}
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
