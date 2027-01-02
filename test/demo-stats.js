'use strict';
// Five weeks of made-up statistics for the demo page. They come out the same each time.
const fs = require('fs'), path = require('path'), { createStats } = require('../app/stats');
module.exports = d => {
  let seed = 7, t = 0; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, DAYS = 35, end = Date.now(), first = new Date(end); first.setDate(first.getDate() - DAYS + 1); first.setHours(0, 0, 0, 0);
  const s = createStats(path.join(d, 'stats'), { write: (f, x) => fs.writeFileSync(f, x), keep: () => ({ days: 365, names: 7 }), now: () => t });
  const V = [['a', 'Netherlands', '198.51.100.', 'NL'], ['b', 'Switzerland', '198.51.101.', 'CH'], ['c', 'United States', '198.51.102.', 'US']], total = {}, speeds = [], ips = {};
  const HOSTS = ['tracker.example.org', 'www.example.com', 'cdn.example.com', 'api.example.net', 'images.example.net', 'updates.example.org', 'mail.example.co.uk', 'video.example.tv', 'static.example.tv', 'news.example.ca', 'time.example.io', 'search.example.com'];
  let at = null;
  for (let h = 0; ; h++) {
    t = first.getTime() + h * 3600e3 + 60e3; if (t > end - 60e3) break; const hour = new Date(t).getHours(), roll = rnd(), next = !at || (at !== V[0] && roll < .25) ? V[0] : at === V[0] && roll < .03 ? V[1 + Math.floor(rnd() * 1.6)] : at;
    if (next !== at) {
      if (at) { s.sessionEnd(next === V[0] ? 'switched' : 'dropped'); if (next !== V[0]) { s.vpnAdd(at[0], 'drops', 1, at[1]); total[at[0]].drops++; s.time('down', 9e4); } }
      const ip = next[2] + (20 + Math.floor(rnd() * 5)); s.session({ vpn: next[0], name: next[1], ip, country: next[3], why: !at ? 'start' : next === V[0] ? 'failback' : 'failover' }); s.vpnAdd(next[0], 'connects', 1, next[1]);
      const o = total[next[0]] ||= { rx: 0, tx: 0, ms: 0, connects: 0, drops: 0, fails: 0, ips: [] }; o.connects++; const e = ips[ip] ||= (o.ips.unshift({ ip, country: next[3], first: t, last: t, times: 0 }), o.ips[0]); e.times++; at = next;
    }
    const busy = Math.max(.03, Math.sin((hour - 6) / 18 * Math.PI)) * (.5 + rnd()), rx = Math.round(busy * 2.2e9), tx = Math.round(rx * .22), o = total[at[0]]; o.rx += rx; o.tx += tx; o.ms += 3600e3; ips[Object.keys(ips).find(i => i.startsWith(at[2]))].last = t;
    s.vpnAdd(at[0], 'rx', rx, at[1]); s.vpnAdd(at[0], 'tx', tx, at[1]); s.peak(at[0], busy * 6e7, at[1]); s.time('on', 3600e3, at[0], at[1]); for (let i = 0; i < 12; i++) s.watched(true);
    for (let m = 0; m < 56; m += 4) { t += 4 * 60e3; for (const [id, part] of [['1', .8], ['2', hour > 7 ? .2 : 0]]) if (part) { s.client(id, 'down', Math.round(rx * part / 14), at[0]); s.client(id, 'up', Math.round(tx * part / 14), at[0]); } }
    for (const [i, n] of HOSTS.entries()) { for (let k = 0; k < rnd() * 14 / (i + 1); k++) s.host('1', n); if (hour > 7 && i % 2) for (let k = 0; k < rnd() * 20 / i; k++) s.host('2', n); }
    if (hour === 4) for (const v of V) speeds.unshift({ t, id: v[0], name: v[1], mbps: Math.round((v === V[0] ? 90 : v === V[1] ? 74 : 48) + rnd() * 16), ms: 18 + Math.round(rnd() * 9), auto: true });
  }
  // What the leak watch found, longer ago than the week that the page shows first
  const found = [[12, false, 'The lock in the routing is complete', 'Part of it was gone. It was added again. Missing: 5094'], [20, true, 'Websites see the VPN address', 'They see your home address 203.0.113.7']].map(([ago, leak, name, detail]) => ({ t: end - ago * 864e5, ok: false, leak, counted: true, vpn: 'Netherlands', checks: [{ name, ok: false, leak, detail }] }));
  s.sessionEnd('restart'); s.save(); for (const x of found) s.rejudge(x.t, 1);
  fs.writeFileSync(path.join(d, 'totals.json'), JSON.stringify({ since: first.getTime(), vpn: total, clients: { 1: { up: 1.6e11, down: 7.2e11 }, 2: { up: 4e10, down: 1.8e11 } } }));
  fs.writeFileSync(path.join(d, 'history.json'), JSON.stringify({ leaks: [{ t: end - 5 * 3600e3, auto: true, vpn: 'Netherlands', ok: true, leak: false, list: [{ title: 'Connection right now', ok: true, checks: [{ name: 'No traffic left outside the VPN', ok: true, detail: '3 attempts used the VPN, 0 were blocked' }] }] }], speeds, watch: found }));
};
