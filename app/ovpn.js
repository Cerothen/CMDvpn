'use strict';
// Runs OpenVPN whenever the controller leaves a config file, as a user that can only manage network links.
const fs = require('fs'), { spawn } = require('child_process');
function runner(conf, statusFile, cmd = '/usr/sbin/openvpn', pre = []) {
  let id = '', child = null, on = true;
  const status = o => { fs.writeFileSync(statusFile + '.tmp', JSON.stringify(o)); fs.renameSync(statusFile + '.tmp', statusFile); };
  const kill = () => new Promise(r => { const c = child; child = null; if (!c || c.exitCode !== null || c.signalCode !== null || !c.pid) return r(); const t = setTimeout(() => c.kill('SIGKILL'), 3000); c.once('exit', () => { clearTimeout(t); r(); }); c.kill(); });
  async function check() {
    let want = ''; try { want = (/^# id (\w+)/.exec(fs.readFileSync(conf, 'utf8')) || [])[1] || ''; } catch { /* no OpenVPN wanted */ }
    if (want === id) return;
    await kill(); id = want; status({ id, state: id ? 'starting' : 'off', dns: '' });
    if (!id) return;
    const me = id, c = child = spawn(cmd, [...pre, '--config', conf], { stdio: ['ignore', 'pipe', 'pipe'] });
    let dns = '', error = '', buf = '';
    const line = l => {
      if (id !== me) return;
      if (/PUSH_REPLY/.test(l)) dns = (/dhcp-option DNS (\d+\.\d+\.\d+\.\d+)/.exec(l) || [])[1] || dns;
      else console.log(l);
      if (/AUTH_FAILED/.test(l)) error = 'The VPN rejected the username or password';
      else if (/error|cannot|failed/i.test(l) && !error) error = l.slice(0, 200);
      if (/Initialization Sequence Completed/.test(l)) status({ id: me, state: 'up', dns });
    };
    const data = d => { buf += d; const p = buf.split('\n'); buf = p.pop().slice(-4000); p.forEach(line); };
    c.stdout.on('data', data); c.stderr.on('data', data);
    c.on('error', e => { error = e.message; if (id === me) status({ id: me, state: 'exited', dns, error }); });
    c.on('exit', () => { if (id === me) status({ id: me, state: 'exited', dns, error: error || 'OpenVPN stopped' }); });
  }
  (async () => { while (on) { await check().catch(e => console.error(e.message)); await new Promise(r => setTimeout(r, 400)); } })();
  return () => { on = false; return kill(); };
}
module.exports = { runner };
if (require.main === module) { // one for the VPN in use, one for testing another
  const stops = [runner('/run/vpngw/openvpn.conf', '/run/vpngw-ovpn/status.json'), runner('/run/vpngw/openvpn-test.conf', '/run/vpngw-ovpn/status-test.json')];
  process.on('SIGTERM', () => Promise.all(stops.map(s => s())).then(() => process.exit(0)));
}
