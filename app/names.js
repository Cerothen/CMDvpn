'use strict';
// Which hostnames clients look up. Runs as its own user and only listens: tcpdump gets a copy of each DNS question that
// arrives, so nothing here sits in the way of the traffic, and lookups work the same whether this runs or not.
const fs = require('fs'), crypto = require('crypto'), { spawn } = require('child_process');
const clean = s => { const n = String(s).toLowerCase().replace(/\.$/, ''); return n.length <= 253 && /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(n) && !/\.arpa$|^[\d.]+$/.test(n) ? n : ''; };

// The latest names, numbered, for the controller to pick up. It remembers the last number it has seen.
// One visit asks for the same name several times (IPv4, IPv6, retries), so repeats within the gap count once.
function createRing(file, { gap = 10000, max = 2000 } = {}) {
  const run = crypto.randomBytes(6).toString('hex'), recent = new Map(); let items = [], seq = 0, changed = true;
  return {
    add(ip, who, raw) {
      const name = clean(raw), key = `${ip}|${who}|${name}`, now = Date.now(); if (!name || now - (recent.get(key) || 0) < gap) return;
      recent.set(key, now); if (recent.size > 5000) for (const [k, t] of recent) if (now - t >= gap || recent.size > 5000) recent.delete(k);
      items.push([++seq, ip, who, name]); if (items.length > max) items = items.slice(-max); changed = true;
    },
    clear() { if (items.length) { items = []; changed = true; } },
    flush() { if (!changed) return; fs.writeFileSync(file + '.tmp', JSON.stringify({ run, items }), { mode: 0o640 }); fs.renameSync(file + '.tmp', file); changed = false; },
  };
}
// 02:00:00:00:00:51 > 02:00:00:00:00:60, ethertype IPv4 (0x0800), length 75: 192.168.70.51.52914 > 192.168.70.60.53: 5018+ [1au] A? example.com. (33)
// From a device that is connected with WireGuard there is no MAC address: ip: 100.127.250.2.52914 > 100.127.250.1.53: 5018+ A? example.com. (29)
function parseLine(l) {
  const m = /^(?:((?:[0-9a-f]{2}:){5}[0-9a-f]{2}) > .*?|ip|IP4?):? (\d+\.\d+\.\d+\.\d+)\.\d+ > \d+\.\d+\.\d+\.\d+\.53: .*? [A-Z][A-Z0-9]*\? (\S+) \(\d+\)$/.exec(l);
  return m && clean(m[3]) ? { mac: m[1] || '', ip: m[2], name: clean(m[3]) } : null;
}
const argsFor = dev => ['-Q', 'in', '-p', '-l', '-n', '-t', '-e', '-i', dev, 'udp dst port 53'];
function runner(conf, file, cmd = 'tcpdump', args) {
  const ring = createRing(file), ears = new Map(); let on = true; // one for each network port: the main one, and those of isolated clients
  const listen = dev => { let child = null, retry = 0;
  const start = () => {
    let buf = '', note = ''; const c = child = spawn(cmd, args || argsFor(dev), { stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', d => { buf += d; const p = buf.split('\n'); buf = p.pop().slice(-2000); for (const l of p) { const q = parseLine(l); if (q) ring.add(q.ip, q.mac, q.name); } });
    c.stderr.on('data', d => { note = (note + d).slice(-500); });
    const over = why => { if (child !== c) return; child = null; retry = Date.now() + 60000; console.error(`Hostnames are not counted: ${why}. Trying again in a minute`); };
    c.on('error', e => over(e.code === 'ENOENT' ? 'tcpdump is not installed' : e.message)); c.on('exit', () => over(note.trim().split('\n').pop() || 'tcpdump stopped'));
  };
  const kill = () => { const c = child; child = null; if (c) c.kill(); };
  return { kill, on: () => { if (!child && Date.now() >= retry) start(); } }; };
  const kill = () => { for (const e of ears.values()) e.kill(); ears.clear(); };
  const check = () => {
    let want = {}; try { want = JSON.parse(fs.readFileSync(conf, 'utf8')); } catch { /* off */ }
    const devs = want.on === true ? [require('./lib').LAN, ...(want.devs || [])] : [];
    for (const [d, e] of ears) if (!devs.includes(d)) { e.kill(); ears.delete(d); } for (const d of devs) { if (!ears.has(d)) ears.set(d, listen(d)); ears.get(d).on(); } if (!devs.length) ring.clear();
    ring.flush();
  };
  (async () => { while (on) { try { check(); } catch (e) { console.error(e.message); } await new Promise(r => setTimeout(r, 1000)); } })();
  return () => { on = false; kill(); };
}
module.exports = { createRing, parseLine, runner };
if (require.main === module) { require('./say')('names'); const stop = runner('/run/vpngw/names.json', '/run/vpngw-names/names.json'); process.on('SIGTERM', () => { stop(); process.exit(0); }); }
