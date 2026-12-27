'use strict';
// Encrypts single values in the settings files (AES-256-GCM). The key is in a folder of its own, made by setup.sh, so a copy of the settings
// alone gives no VPN keys or passwords away. It can't stop someone who can read both.
const fs = require('fs'), crypto = require('crypto');
const MARK = 'enc:1:';
function vault(file = process.env.VPNGW_KEY || '/etc/vpngw-key/secrets.key') {
  let kept; // read on first use
  const key = () => { if (!kept) { const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex'); if (k.length !== 32) throw new Error(`The key file ${file} is damaged`); kept = k; } return kept; };
  return {
    hide(text) { // an empty value stays empty
      if (!text) return text; const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return MARK + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
    },
    show(text) { // throws if the key is not the one it was encrypted with
      if (typeof text !== 'string' || !text.startsWith(MARK)) return text; const b = Buffer.from(text.slice(MARK.length), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12), { authTagLength: 16 }); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    },
  };
}
module.exports = { vault };
