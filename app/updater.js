'use strict';
// Does what the web page's Updates tab asks for. Runs as root for a moment, started by vpngw-updater.path when the web service
// leaves a request. A request can only ask for the newest release: never for a version, an address or a file.
const fs = require('fs'), path = require('path'), { find, source, update } = require('./update');
const DIR = process.env.VPNGW_UPDATE || '/run/vpngw-update', ASK = path.join(DIR, 'ask/request'), STATUS = path.join(DIR, 'status.json');
const status = o => { const f = STATUS + '.tmp'; fs.writeFileSync(f, JSON.stringify(o), { mode: 0o644 }); fs.renameSync(f, STATUS); };
function read() { // the web service owns this folder, so neither links nor pipes are followed
  try {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants, fd = fs.openSync(ASK, O_RDONLY | O_NOFOLLOW | O_NONBLOCK), b = Buffer.alloc(40);
    try { return /^(check|install)( pre)?$/.exec(b.toString('utf8', 0, fs.fstatSync(fd).isFile() ? fs.readSync(fd, b, 0, 40, 0) : 0)); } finally { fs.closeSync(fd); }
  } finally { fs.rmSync(ASK, { recursive: true, force: true }); }
}
async function serve(opt = {}) {
  const m = read(); if (!m) throw new Error('Not a valid request');
  if (m[1] === 'install' && process.env.VPNGW_DOCKER) throw new Error('In Docker, a new version comes as a new image');
  const pre = !!m[2] && (opt.from || source()).branch === 'main', lines = [], base = { pre, step: m[1], started: Date.now() }, log = l => { console.log(l); lines.push(l); status({ ...base, running: true, lines }); };
  status({ ...base, running: true, lines });
  try {
    const got = await find({ ...opt, pre }), { version, newer, notes, prerelease } = got, found = { version, newer, notes: String(notes || '').slice(0, 8000), prerelease };
    const installed = m[1] === 'install' && newer && await update({ ...opt, found: got, log });
    status({ ...base, running: false, at: Date.now(), found, installed: !!installed, lines });
  } catch (e) { console.error(e.message); status({ ...base, running: false, at: Date.now(), error: e.message, lines }); }
}
module.exports = { serve };
if (require.main === module) serve().catch(e => { console.error(e.message); process.exit(1); });
