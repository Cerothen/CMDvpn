'use strict';
// Shows the page on this computer with made-up data: node test/demo.js, then https://localhost:8123 (password: demo-password)
const fs = require('fs'), path = require('path'), U = require('./util'), d = U.temp();
const c = (id, name, ip, mac, user, enabled = true, more = {}) => ({ id, name, ip, mac, user, enabled, ...more, salt: 'ab', hash: '0'.repeat(64) });
const away = require('../app/wgin').newKeys(); setInterval(() => fs.writeFileSync(path.join(d, 'shakes'), `${away.pub}\t${Math.floor(Date.now() / 1000) - 40}\n`), 3000);
fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ profiles: [['a', 'Netherlands', 'nl'], ['b', 'Switzerland', 'ch'], ['c', 'United States', 'us']].map(([id, name, h]) => ({ id, name, text: U.wg(h + '.example.com') })),
  clients: [c('1', 'Media server', '192.168.70.51', '02:00:00:00:00:51', 'media-server-4f2a', true, { via: 'g:tv' }), c('2', 'Laptop browser', '', '', 'laptop-91bc'), c('3', 'Old phone', '192.168.70.88', '', 'old-phone-07de', false),
    { ...c('4', 'Travel phone', '', '', 'travel-phone-5d1e'), ways: ['wireguard'], wg: { ip: '100.127.250.2', pub: away.pub, made: Date.now() - 9 * 864e5 } }, c('5', 'Camera recorder', '10.213.0.42', '', 'camera-recorder-5d1e', true, { port: 'eth1', vlan: 10, slot: 10 })],
  wg: { enabled: true, port: 51820, away: true, host: '' },
  forwards: [{ proto: 'tcp', port: 8443, toPort: 8080, client: '5', side: 'home' }],
  groups: [{ id: 'tv', name: 'Streaming', vpns: ['c', 'b'], order: 'mine', by: 'speed', spare: false }, { id: 'games', name: 'Games', vpns: ['a', 'b'], order: 'best', by: 'ping', spare: false }],
  alerts: [['p', 'My phone', 'ntfy', ['leak', 'down', 'device'], { server: 'http://192.168.70.9:8090', topic: 'gateway' }], ['d', 'Home server channel', 'discord', ['leak', 'down', 'switch', 'device'], { webhook: 'https://discord.com/api/webhooks/123456/made-up' }]].map(([id, name, kind, events, f]) => ({ id, name, kind, events, enabled: true, data: JSON.stringify(f) })) }));
const w = () => fs.writeFileSync(path.join(d, 'stats.json'), JSON.stringify([{ ip: '192.168.70.90', user: 'laptop-91bc', active: 3, total: 41, up: 1800000, down: 96000000, last: Date.now() }])); w(); setInterval(w, 3000);
require('./demo-stats')(d); fs.writeFileSync(path.join(d, 'router'), '203.0.113.50'); // what the home router says its address is
// Stands in for the updater: finds a made-up release, and installs nothing.
const upd = path.join(d, 'upd'), ask = path.join(upd, 'ask/request'); fs.mkdirSync(path.dirname(ask), { recursive: true });
setInterval(() => {
  let a; try { a = fs.readFileSync(ask, 'utf8'); } catch { return; } fs.rmSync(ask); const [step, ...o] = a.split(' '), t = Date.now(), list = [['2027.02.03.0900', true, 'New\n- Something that is still being tried'], ['2027.01.02.0900', false, 'New\n- Something useful\n\nFixed\n- Something annoying'], ['2026.12.27.1741', false, 'The first release']];
  const recent = list.map(([version, prerelease, notes]) => ({ version, prerelease, notes })), found = { ...recent[o.includes('pre') ? 0 : 1], newer: true };
  fs.writeFileSync(path.join(upd, 'status.tmp'), JSON.stringify({ step, started: t, at: t, running: false, found, recent, lines: [], ...(step === 'install' ? { error: 'This is a demo' } : {}) })); fs.renameSync(path.join(upd, 'status.tmp'), path.join(upd, 'status.json'));
}, 200);
const ps = U.start(d, 8123, { MOCK_SECOND: '300' }); process.on('exit', () => ps.forEach(p => p.kill())); for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit());
if (process.env.PLAIN) require('http').createServer((q, s) => { const r = require('https').request({ host: '127.0.0.1', port: 8123, path: q.url, method: q.method, headers: q.headers, rejectUnauthorized: false }, x => { const h = { ...x.headers }; if (h['set-cookie']) h['set-cookie'] = h['set-cookie'].map(v => v.replace(' Secure;', '')); s.writeHead(x.statusCode, h); x.pipe(s); }); r.on('error', () => s.destroy()); q.pipe(r); }).listen(Number(process.env.PLAIN), '127.0.0.1');
