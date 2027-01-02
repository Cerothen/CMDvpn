'use strict';
// When to look for a new version, and when to install one without being asked. Used by the controller, which knows when the VPN is up, when
// it is quiet and whom to tell. It can't install anything: the web service passes what is due on to the updater (see updater.js).
const fs = require('fs'), path = require('path');
const MODES = ['off', 'notify', 'auto'], START = { mode: 'notify', pre: false, every: 24, at: '' }; // every: hours. at: blank means the quietest hour
const HOUR = 3600e3, minutes = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// file: where it remembers what it saw. status: what the updater reported last. hands: whether this gateway may install updates by itself.
function createSchedule({ file, status, write, settings, quiet, announce, log, hands, started = Date.now(), second = 1000, now = Date.now }) {
  let mem = { checked: 0, version: '', told: '', tried: '', seen: 0 }; // tried: the version that was installed automatically, or that failed
  try { mem = { ...mem, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* nothing yet */ }
  const read = () => { try { return JSON.parse(fs.readFileSync(status, 'utf8')); } catch { return null; } }, keep = x => { Object.assign(mem, x); write(file, JSON.stringify(mem)); };
  const clock = () => settings().at || quiet(), auto = () => settings().mode === 'auto' && hands;
  function inHour() { const d = new Date(now()); return (d.getHours() * 60 + d.getMinutes() - minutes(clock()) + 1440) % 1440 < 60; }
  return {
    clock, get mem() { return mem; },
    // Reads the last report and tells about it, once.
    look() {
      const s = read(); if (!s || s.running || !s.at || s.at === mem.seen) return;
      const f = s.found, was = mem.told; keep({ seen: s.at, checked: s.error && s.step === 'check' ? s.at - (settings().every - 1) * HOUR : s.at, ...(f ? { version: f.newer && !s.installed ? f.version : '' } : {}) }); // an answer that failed is tried again in an hour
      if (s.step === 'install' && s.auto) {
        if (s.installed) { log(`Version ${f.version} was installed automatically`); return announce('update', 'success', `Version ${f.version} is installed`, 'It was installed automatically, and the VPN is connected again.'); }
        if (s.error) { keep({ tried: f ? f.version : mem.tried }); log(`The automatic update failed: ${s.error}`, { level: 'warn' }); return announce('update', 'failure', 'The automatic update failed', `${s.error}\nIt is not tried again by itself until there is a newer version.`); }
      }
      if (f && f.newer && !s.installed && f.version !== was && settings().mode !== 'off') {
        keep({ told: f.version }); log(`Version ${f.version} is out`);
        announce('update', 'info', `Version ${f.version} is out`, auto() && f.version !== mem.tried ? `It is installed by itself at about ${clock()}.` : 'You can read what changed and install it under System > Updates.');
      }
    },
    // What the updater should do now: "check", "install" or nothing.
    due(connected) {
      const o = settings(), s = read(); if (o.mode === 'off' || !connected || s && s.running || now() - started < 120 * second) return '';
      if (now() - mem.checked >= o.every * HOUR) { keep({ checked: now() }); return 'check'; }
      if (!auto() || !mem.version || mem.version === mem.tried || !inHour()) return '';
      keep({ tried: mem.version }); return 'install';
    },
    view: () => ({ clock: clock(), next: settings().mode === 'off' ? 0 : mem.checked + settings().every * HOUR, waiting: auto() && mem.version && mem.version !== mem.tried ? mem.version : '', failed: mem.version && mem.version === mem.tried ? mem.version : '' }),
  };
}
module.exports = { MODES, START, createSchedule };
