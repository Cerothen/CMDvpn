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
export const mbps = (bitsPerSecond: number) => { const n = bitsPerSecond / 1e6; return `${n.toLocaleString(locale, { maximumFractionDigits: n < 10 ? 1 : 0 })} Mbps`; };
/** "3 d 4 h", "2 h 5 min", "12 min" */
export function duration(ms: number) {
  const m = Math.floor(ms / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d} d ${h % 24} h` : h ? `${h} h ${m % 60} min` : m ? `${m} min` : ms > 0 ? 'Under a minute' : 'None';
}
const shortDay = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }), longDay = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' });
/** A day such as "2026-12-27", or a time. */
export const dayName = (day: string | number, long = false) => (long ? longDay : shortDay).format(typeof day === 'string' ? new Date(`${day}T12:00:00`) : day);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString(locale)} ${n === 1 ? one : many}`;
