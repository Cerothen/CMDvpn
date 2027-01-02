'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { spawn, execFileSync } = require('child_process');
const K = Buffer.alloc(32, 7).toString('base64');
exports.K = K;
exports.wg = h => `[Interface]\nPrivateKey = ${K}\nAddress = 10.2.0.2/32, fd00::2/128\nDNS = 10.2.0.1\nPostUp = touch /tmp/evil\n[Peer]\nPublicKey = ${K}\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = ${h}:51820\n`;
exports.temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vpngw-'));
exports.cert = dir => execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,DNS:auth.test,IP:127.0.0.1', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
// Two free ports in a row. run.sh gives each group a range of its own, below the ones the system hands out, so tests side by side never meet.
let next = Number(process.env.PORTS) || 10000 + process.pid % 9000;
exports.ports = async () => {
  const free = p => new Promise(r => { const s = net.createServer().once('error', () => r(false)).listen(p, '127.0.0.1', () => s.close(() => r(true))); });
  for (;;) { const p = next; next += 2; if (await free(p) && await free(p + 1)) return p; }
};
// Where the controller answers. The web page can be up before it is.
const sockOf = d => process.platform === 'win32' ? `\\\\.\\pipe\\vpngw-${path.basename(d)}` : path.join(d, 'c.sock');
exports.controllerUp = d => new Promise(r => { const s = net.connect(sockOf(d), () => { s.destroy(); r(true); }).on('error', () => r(false)); });
exports.start = (d, port, extra = {}) => {
  const { hashPw } = require('../app/web'); if (!fs.existsSync(path.join(d, 'config.json'))) fs.writeFileSync(path.join(d, 'config.json'), '{}');
  exports.cert(d); if (!fs.existsSync(path.join(d, 'secrets.key'))) fs.writeFileSync(path.join(d, 'secrets.key'), 'ab'.repeat(32) + '\n'); fs.writeFileSync(path.join(d, 'auth.json'), JSON.stringify({ password: hashPw('demo-password') }));
  const sock = sockOf(d); for (const s of ['web', 'ovpn']) fs.mkdirSync(path.join(d, 'logs', s), { recursive: true });
  const env = { ...process.env, VPNGW_MOCK: '1', VPNGW_KEY: path.join(d, 'secrets.key'), VPNGW_DIR: d, VPNGW_RUN: d, VPNGW_SOCK: sock, VPNGW_LOGS: path.join(d, 'logs'), WEB_DIR: d, WEB_PORT: port, WEB_HTTP_PORT: port + 1, WEB_HOST: '127.0.0.1', SOCKS_STATS: path.join(d, 'stats.json'), VPNGW_UPDATE: path.join(d, 'upd'), OVPN_STATUS: path.join(d, 'ovpn.json'), DNS_NAMES: path.join(d, 'dns-names.json'), DNS_STATE: path.join(d, 'dns-state.json'), SOCKS_NAMES: path.join(d, 'proxy-names.json'), ...extra };
  return ['net', 'web'].map(n => spawn(process.execPath, [path.join(__dirname, `../app/${n}.js`)], { env, stdio: process.env.SHOW ? 'inherit' : ['ignore', 'ignore', 'inherit'] }));
};
