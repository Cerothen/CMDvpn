'use strict';
// When a client may use the gateway: its switch, an end time, and hours of the week. No side effects, so it can be tested.
// until: a time in milliseconds, or nothing. hours: [{ days: [1, 2], from: '08:00', to: '22:00' }], or nothing for always. 0 is Sunday.
// "to" is on the next day if it isn't later than "from", and the hours count for the day they start on. Times are in the process's time zone.
const DAY = 864e5, clock = /^([01]\d|2[0-3]):[0-5]\d$/;
function spans(hours, now, days) { // when it is open, from yesterday on
  const out = [], d = new Date(now);
  for (let i = -1; i <= days; i++) {
    const at = (t, more = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + more, ...t.split(':').map(Number)).getTime(), day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, 12).getDay();
    for (const h of hours) if (h.days.includes(day)) out.push([at(h.from), at(h.to, h.to <= h.from ? 1 : 0)]);
  }
  return out;
}
const allowed = (c, now = Date.now()) => !!c.enabled && !(c.until && now >= c.until) && (!c.hours || spans(c.hours, now, 0).some(([a, b]) => now >= a && now < b));
// For the page. why: what keeps it out (off, ended or hours). next: when that changes by itself, or 0.
function look(c, now = Date.now()) {
  if (!c.enabled) return { open: false, why: 'off', next: 0 };
  if (c.until && now >= c.until) return { open: false, why: 'ended', next: 0 };
  const before = t => (t && !(c.until && c.until <= t) ? t : 0); if (!c.hours) return { open: true, why: '', next: c.until || 0 };
  const list = spans(c.hours, now, 8); let end = now;
  for (let s; (s = list.find(([a, b]) => a <= end && b > end));) end = s[1];
  if (end > now) return { open: true, why: '', next: before(end - now > 7 * DAY ? 0 : end) || c.until || 0 };
  return { open: false, why: 'hours', next: before(Math.min(...list.map(s => s[0]).filter(a => a > now))) };
}
// Checks what a form or a file says. Returns only what is set. past: an end time that is over is fine.
function check(b, bad, past) {
  const out = {};
  if (b.until) { if (!Number.isInteger(b.until) || b.until < 0 || b.until > Date.now() + 3660 * DAY) throw bad('until', 'The end of the access is not a valid time'); if (!past && b.until <= Date.now()) throw bad('until', 'Choose a time in the future'); out.until = b.until; }
  if (b.hours && !(Array.isArray(b.hours) && !b.hours.length)) {
    if (!Array.isArray(b.hours) || b.hours.length > 14) throw bad('hours', 'Add from 1 to 14 lines of hours');
    out.hours = b.hours.map(h => {
      if (!h || !Array.isArray(h.days) || !h.days.length || h.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw bad('hours', 'Choose at least one day for each line');
      if (![h.from, h.to].every(t => typeof t === 'string' && clock.test(t))) throw bad('hours', 'Enter times such as 08:00');
      return { days: [...new Set(h.days)].sort(), from: h.from, to: h.to };
    });
  }
  return out;
}
module.exports = { allowed, look, check };
