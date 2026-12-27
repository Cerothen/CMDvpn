'use strict';
// Data limits, such as 1 TB over 1 month, for clients and VPNs. No side effects, so it can be tested.
// { bytes, n, unit, start }: n units long, counted from midnight at the start of the day "start", which may also lie ahead.
// Days, weeks and months follow the calendar in the process's time zone. A month that is too short for the day begins on its last one.
const UNITS = { hour: 720, day: 366, week: 52, month: 24 }, DAY = 864e5, HOUR = 3600e3; // and the longest period of each
const parts = s => s.split('-').map(Number), number = (y, m, d) => Date.UTC(y, m, d) / DAY; // days as plain numbers, so clock changes don't matter
// The period that this moment is in: which one it is, counted from the start, and when it begins and ends.
function period(l, now = Date.now()) {
  const [y, m, d] = parts(l.start), t = new Date(now);
  if (l.unit === 'hour') { const base = new Date(y, m - 1, d).getTime(), k = Math.floor((now - base) / (l.n * HOUR)); return { k, from: base + k * l.n * HOUR, to: base + (k + 1) * l.n * HOUR }; }
  if (l.unit === 'month') {
    const at = k => new Date(y, m - 1 + k * l.n, Math.min(d, new Date(y, m + k * l.n, 0).getDate())).getTime();
    let k = Math.floor(((t.getFullYear() - y) * 12 + t.getMonth() - m + 1) / l.n); if (at(k) > now) k--; return { k, from: at(k), to: at(k + 1) };
  }
  const long = l.n * (l.unit === 'week' ? 7 : 1), first = number(y, m - 1, d), k = Math.floor((number(t.getFullYear(), t.getMonth(), t.getDate()) - first) / long);
  const at = i => new Date(y, m - 1, d + i * long).getTime(); return { k, from: at(k), to: at(k + 1) };
}
const key = l => [l.n, l.unit, l.start].join(' '); // the same as long as the periods are
// Checks what a form or a file says. Returns the limit, or null for none.
function check(b, bad) {
  if (b === undefined || b === null) return null; const no = m => { throw bad('limit', m); };
  if (typeof b !== 'object') no('The data limit is not valid');
  if (!Number.isInteger(b.bytes) || b.bytes < 1e6 || b.bytes > 1e15) no('Enter a data limit from 1 MB to 1000 TB');
  if (!Object.hasOwn(UNITS, b.unit)) no('Choose hours, days, weeks or months for the data limit'); if (!Number.isInteger(b.n) || b.n < 1 || b.n > UNITS[b.unit]) no(`The period of the data limit must be from 1 to ${UNITS[b.unit]} ${b.unit}s`);
  const ok = typeof b.start === 'string' && /^20\d\d-\d\d-\d\d$/.test(b.start) && (([y, m, d]) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d; })(parts(b.start));
  if (!ok) no('Enter the date on which a period of the data limit starts'); return { bytes: b.bytes, n: b.n, unit: b.unit, start: b.start };
}
module.exports = { period, key, check };
