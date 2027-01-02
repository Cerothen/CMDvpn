'use strict';
// For every service but the controller: what it prints also goes into a file that the controller reads for the log on the web page. The folder
// belongs to the service, is closed to others, and outlives a restart of it. Nothing here may ever stop the service, so a log that can't be written is left out.
const fs = require('fs'), path = require('path'), { format } = require('util'), MOST = 300e3;
module.exports = name => {
  const file = path.join(process.env.VPNGW_LOGS || '/run/vpngw-log', name, 'log'); let size = -1;
  const put = (l, m, id) => {
    try {
      if (size < 0) { try { size = fs.statSync(file).size; } catch { size = 0; } }
      if (size > MOST) { fs.renameSync(file, file + '.old'); size = 0; } // the reader finishes the old one first
      const s = JSON.stringify({ t: Date.now(), l, m: String(m).slice(0, 2000), ...(id ? { id } : {}) }) + '\n'; fs.appendFileSync(file, s, { mode: 0o644 }); size += Buffer.byteLength(s);
    } catch { /* see above */ }
  };
  const out = console.log, err = console.error;
  console.log = (...a) => { out(...a); put('info', format(...a)); }; console.error = (...a) => { err(...a); put('error', format(...a)); };
  process.on('uncaughtExceptionMonitor', e => put('error', e && e.stack || e));
  return (m, id, level = 'info') => { out(m); put(level, m, id); }; // id: the tunnel it is about
};
