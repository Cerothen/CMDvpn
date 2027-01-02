'use strict';
// Does what the web page's Updates tab asks for. Runs as root for a moment, started by vpngw-updater.path when the web service
// leaves a request. A request can only ask for the newest release: never for a version, an address or a file.
const fs = require('fs'), http = require('http'), path = require('path'), { find, source, update } = require('./update');
const DIR = process.env.VPNGW_UPDATE || '/run/vpngw-update', ASK = path.join(DIR, 'ask/request'), STATUS = path.join(DIR, 'status.json');
const status = o => { const f = STATUS + '.tmp'; fs.writeFileSync(f, JSON.stringify(o), { mode: 0o644 }); fs.renameSync(f, STATUS); };
function read() { // the web service owns this folder, so neither links nor pipes are followed
  try {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants, fd = fs.openSync(ASK, O_RDONLY | O_NOFOLLOW | O_NONBLOCK), b = Buffer.alloc(40);
    try { return /^(check|install)( pre)?( auto)?$/.exec(b.toString('utf8', 0, fs.fstatSync(fd).isFile() ? fs.readSync(fd, b, 0, 40, 0) : 0)); } finally { fs.closeSync(fd); }
  } finally { fs.rmSync(ASK, { recursive: true, force: true }); }
}
async function serve(opt = {}) {
  const m = read(); if (!m) throw new Error('Not a valid request');
  if (m[1] === 'install' && process.env.VPNGW_DOCKER) throw new Error('In Docker, a new version comes as a new image');
  const pre = !!m[2] && (opt.from || source()).branch === 'main', auto = !!m[3], lines = [], base = { pre, auto, step: m[1], started: Date.now() }, log = l => { console.log(l); lines.push(l); status({ ...base, running: true, lines }); };
  status({ ...base, running: true, lines });
  try {
    const got = await find({ ...opt, pre }), { version, newer, notes, prerelease, recent } = got; Object.assign(base, { found: { version, newer, notes: String(notes || '').slice(0, 8000), prerelease }, recent });
    // Nobody is watching an automatic update, so it also has to bring the VPN back.
    const installed = m[1] === 'install' && newer && await update({ ...opt, found: got, log, ...(auto ? { after: await vpnWatch(opt.vpn) } : {}) });
    status({ ...base, running: false, at: Date.now(), installed: !!installed, lines });
  } catch (e) { console.error(e.message); status({ ...base, running: false, at: Date.now(), error: e.message, lines }); }
}
// Notes whether a VPN is connected now. The function it returns waits until one is again, and throws if that takes too long.
const vpnUp = () => new Promise(ok => {
  const r = http.request({ socketPath: '/run/vpngw/control.sock', path: '/health', method: 'POST', timeout: 5000 }, s => { let b = ''; s.on('data', d => { b += d; }); s.on('end', () => { try { ok(JSON.parse(b).status === 'connected'); } catch { ok(false); } }); });
  r.on('timeout', () => r.destroy()); r.on('error', () => ok(false)); r.end('{}');
});
async function vpnWatch({ up = vpnUp, wait = (Number(process.env.VPNGW_VPN_WAIT) || 300) * 1000, step = 3000 } = {}) {
  if (!await up()) return undefined;
  return async () => { for (const end = Date.now() + wait; Date.now() < end; await new Promise(r => setTimeout(r, step))) if (await up()) return; throw new Error('no VPN connected in time'); };
}
module.exports = { serve };
if (require.main === module) { require('./say')('updater'); serve().catch(e => { console.error(e.message); process.exit(1); }); }
