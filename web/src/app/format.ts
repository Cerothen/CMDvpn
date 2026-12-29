/** The one place that turns numbers and times into words, in the language of the page. */
import i18n, { t } from '../i18n';

// Making a formatter is slow, so each is made once for each language.
const made = new Map<string, Intl.DateTimeFormat | Intl.RelativeTimeFormat>();
/** The browser's own kind of English, German and so on, such as en-CA, which decides how dates look. */
const locale = () => navigator.languages.find((l) => l.slice(0, 2) === i18n.language) ?? i18n.language;
const dates = (name: string, how: Intl.DateTimeFormatOptions) => (at: number | Date) => {
  const key = `${locale()} ${name}`, f = (made.get(key) ?? new Intl.DateTimeFormat(locale(), how)) as Intl.DateTimeFormat;
  made.set(key, f);
  return f.format(at);
};
const whole = dates('whole', { dateStyle: 'medium', timeStyle: 'short' }), clock = dates('clock', { hour: '2-digit', minute: '2-digit' });
const shortDay = dates('short', { month: 'short', day: 'numeric' }), longDay = dates('long', { weekday: 'long', month: 'long', day: 'numeric' }), dayOfWeek = dates('week', { weekday: 'short' });
const relative = (n: number, unit: 'minute' | 'hour') => {
  const key = `${locale()} relative`, f = (made.get(key) ?? new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })) as Intl.RelativeTimeFormat;
  made.set(key, f);
  return f.format(-n, unit);
};

export const number = (n: number, digits = 0) => n.toLocaleString(locale(), { maximumFractionDigits: digits });
export const dateTime = (at: number) => whole(at);
export const time = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? clock(at) : whole(at));

/** Recent times are relative, older ones a date. For the middle of a sentence. */
export function agoMid(at: number, never = t('time.neverMid')) {
  if (!at) return never;
  const s = (Date.now() - at) / 1000;
  if (s < 60) return t('time.justNowMid');
  if (s < 3600) return relative(Math.floor(s / 60), 'minute');
  if (s < 86400) return relative(Math.floor(s / 3600), 'hour');
  return dateTime(at);
}
/** The same, to stand on its own. */
export function ago(at: number, never = t('time.never')) { const x = agoMid(at, never); return x.charAt(0).toUpperCase() + x.slice(1); }

/** French counts in octets: Mo, Go. */
export const byteUnit = (unit: string) => (i18n.language === 'fr' ? unit.replace('B', 'o') : unit);
export function size(bytes: number) {
  let n = bytes, i = 0;
  while (n >= 1000 && i < 4) { n /= 1000; i++; }
  return `${number(n, i && n < 100 ? 1 : 0)} ${byteUnit(['B', 'kB', 'MB', 'GB', 'TB'][i])}`;
}
export const mbps = (bitsPerSecond: number) => { const n = bitsPerSecond / 1e6; return t('common.mbps', { mbps: number(n, n < 10 ? 1 : 0) }); };
/** "3 d 4 h", "2 h 5 min", "12 min" */
export function duration(ms: number) {
  const m = Math.floor(ms / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? t('time.days', { d, h: h % 24 }) : h ? `${h} h ${m % 60} min` : m ? `${m} min` : ms > 0 ? t('time.underMinute') : t('common.none');
}
/** A day such as "2026-12-27", or a time. */
export const dayName = (day: string | number, long = false) => (long ? longDay : shortDay)(typeof day === 'string' ? new Date(`${day}T12:00:00`) : day);
/** "Mon" for 1. 2026-02-01 was a Sunday. */
export const weekday = (d: number) => dayOfWeek(new Date(2026, 1, 1 + d));
