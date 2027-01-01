'use strict';
// The automatic proxy setup file (PAC): a small script that tells browsers which sites go through the HTTP proxy.
const net = require('net');
const HOME = '/\\.(local|localhost|lan|internal|home\\.arpa)$/', PRIVATE = '/^(10|127|169\\.254|192\\.168|172\\.(1[6-9]|2\\d|3[01]))(\\.\\d+)+$/';

// What someone typed for a site, such as https://www.Example.com/page or *.example.com. Returns '' if it is none.
function siteOf(v) {
  const s = String(v).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^\*?\./, '').replace(/\.$/, '');
  return s.length <= 253 && (net.isIPv4(s) || /^([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/.test(s)) ? s : '';
}
// mode: only (just the sites go through the VPN) or except (everything else does).
// There is no "DIRECT" behind the proxy: if it doesn't answer, a site that belongs in the VPN must fail and not use the home connection.
// Nothing here looks a name up, because the browser would do that outside the VPN.
const pacFile = ({ mode, sites }, address) => `function FindProxyForURL(url, host) {
  var sites = ${JSON.stringify(sites)}, listed = false, i;
  host = host.toLowerCase().replace(/\\.$/, "");
  if (host.indexOf(".") < 0 && host.indexOf(":") < 0 || ${HOME}.test(host) || ${PRIVATE}.test(host) || host === "::1" || host === "[::1]") return "DIRECT";
  for (i = 0; i < sites.length; i++) if (host === sites[i] || host.slice(-sites[i].length - 1) === "." + sites[i]) listed = true;
  return listed === ${mode === 'only'} ? "PROXY ${address}" : "DIRECT";
}
`;
module.exports = { siteOf, pacFile };
