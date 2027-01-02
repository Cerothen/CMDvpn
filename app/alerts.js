'use strict';
// Where alerts can go, and how each service is written as an Apprise URL. No side effects: alert.py does the sending.
// Every kind is a form: its fields, and url() that turns them into what Apprise takes. "custom" takes any Apprise URL as it is.
const net = require('net'), L = require('./lib');
const EVENTS = ['leak', 'down', 'switch', 'device', 'update'];
const enc = v => encodeURIComponent(v), bad = (field, m) => Object.assign(new Error(m), { field });
// Fields. type: text, secret (never sent back to the page), choice, number or yes. need: what to say if it is empty.
const text = (key, label, o = {}) => ({ key, label, type: 'text', ...o }), secret = (key, label, o = {}) => ({ key, label, type: 'secret', ...o });
const LOCAL = text('ip', 'Local IP address', { optional: true, about: 'Only for a server at home that you entered by name: its address there. Names are looked up through the VPN, which can\'t find it. The server is then reached directly, also while the VPN is down.', placeholder: '192.168.1.20' });
const LOOSE = { key: 'loose', label: 'Accept a certificate that can\'t be checked', type: 'yes', about: 'For a server with a certificate it made itself.' };
const server = (example, o = {}) => text('server', 'Server address', { placeholder: example, need: `Enter the full address, such as ${example}.`, ...o });
const webhook = (label, about, re, example) => secret('webhook', label, { about, need: 'Paste the webhook address.', placeholder: example, test: re, wrong: `That is not the right kind of address. It looks like ${example}` });

// A web address in parts. path has no slash at the end.
function web(v, field = 'server') {
  let u; try { u = new URL(v); } catch { throw bad(field, 'Enter a full address that starts with https:// or http://'); }
  if (!['http:', 'https:'].includes(u.protocol) || !(net.isIPv4(u.hostname) || /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(u.hostname))) throw bad(field, 'Enter a full address that starts with https:// or http://');
  if (u.username || u.password) throw bad(field, 'Leave the username and password out of the address');
  return { s: u.protocol === 'https:' ? 's' : '', host: u.hostname, at: u.host, path: u.pathname.replace(/\/+$/, ''), query: u.searchParams };
}
const loose = f => (f.loose ? '&verify=no' : '');
const phone = v => /^\+?[0-9]{8,15}$/.test(v.replace(/[ ()-]/g, '')), digits = v => v.replace(/[^0-9+]/g, ''), items = v => v.split(',').map(x => x.trim()).filter(Boolean);

const KINDS = [
  { id: 'ntfy', name: 'ntfy', fields: [server('https://ntfy.sh', { start: 'https://ntfy.sh' }), text('topic', 'Topic', { need: 'Enter the topic.', test: /^[A-Za-z0-9_-]{1,64}$/, wrong: 'A topic has only letters, digits, - and _', about: 'On ntfy.sh anyone who knows the topic can read it, so choose one that is hard to guess.' }), secret('token', 'Access token', { optional: true, about: 'Only if the topic is protected.' }), LOCAL, LOOSE],
    url: f => { const w = web(f.server); return `ntfy${w.s}://${f.token ? enc(f.token) + '@' : ''}${w.at}/${f.topic}?mode=private${f.token ? '&auth=token' : ''}${loose(f)}`; }, place: f => `${web(f.server).host}, ${f.topic}` },
  { id: 'discord', name: 'Discord', fields: [webhook('Webhook address', 'In Discord: the channel\'s settings, Integrations, Webhooks.', /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/(\d+)\/([\w-]+)\/?$/, 'https://discord.com/api/webhooks/…')],
    url: (f, k) => { const m = k.fields[0].test.exec(f.webhook); return `discord://${m[1]}/${m[2]}?avatar=no`; } },
  // Sent to exactly the address that was pasted, because Apprise's own default is only fluxer.app and Fluxer moved to fluxer.com.
  // Apprise takes every host with "fluxer.app" in its name for Fluxer's own, and would send the token there.
  { id: 'fluxer', name: 'Fluxer', fields: [webhook('Webhook address', 'In Fluxer: the channel\'s settings, Webhooks. A server of your own works too.', /^https?:\/\/[^/?#@]+((?:\/[\w.~-]+)*)\/webhooks\/(\d{10,})\/([\w-]{16,})\/?$/, 'https://fluxer.com/api/webhooks/…'), LOCAL, LOOSE],
    url: (f, k) => {
      const w = web(f.webhook, 'webhook'), [, path, id, token] = k.fields[0].test.exec(f.webhook);
      if (/^(\w+\.)?fluxer\.app$/i.test(w.host)) return `fluxer://${id}/${token}?avatar=no`;
      if (/fluxer\.app/i.test(w.host)) throw bad('webhook', 'Apprise can\'t send to a server with "fluxer.app" in its name, unless it is Fluxer\'s own. Use another name or its IP address');
      return `fluxer${w.s}://${w.at}/${id}/${token}?mode=private&path=${enc(path || '/')}&avatar=no${loose(f)}`;
    }, place: f => web(f.webhook, 'webhook').host },
  { id: 'telegram', name: 'Telegram', fields: [secret('token', 'Bot token', { need: 'Enter the bot\'s token.', test: /^\d+:[\w-]+$/, wrong: 'A bot token looks like 123456789:ABCdef…', about: 'Message @BotFather in Telegram to make a bot. It gives you the token.' }), text('chat', 'Chat ID', { need: 'Enter the chat ID.', test: /^(-?\d+|@\w+)$/, wrong: 'A chat ID is a number, or a channel name such as @mychannel', about: 'The bot @userinfobot tells you your own. Send your bot a message first, or it may not write to you.' })],
    url: f => `tgram://${f.token}/${enc(f.chat)}/`, place: f => f.chat },
  { id: 'pushover', name: 'Pushover', fields: [secret('user', 'User key', { need: 'Enter your user key.', test: /^[a-z0-9]{30}$/i, wrong: 'A user key has 30 letters and digits' }), secret('token', 'Application token', { need: 'Enter the application token.', test: /^[a-z0-9]{30}$/i, wrong: 'An application token has 30 letters and digits', about: 'Create an application on pushover.net to get one.' })],
    url: f => `pover://${f.user}@${f.token}` },
  { id: 'slack', name: 'Slack', fields: [webhook('Webhook address', 'In Slack: your app\'s settings, Incoming Webhooks.', /^https:\/\/hooks\.slack\.com\/services\/(\w+)\/(\w+)\/(\w+)\/?$/, 'https://hooks.slack.com/services/…')],
    url: (f, k) => { const m = k.fields[0].test.exec(f.webhook); return `slack://${m[1]}/${m[2]}/${m[3]}?image=no`; } },
  { id: 'email', name: 'Email', fields: [text('host', 'Mail server', { need: 'Enter your provider\'s SMTP server.', placeholder: 'smtp.example.com', test: /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i, wrong: 'Enter only the server\'s name or IP address' }),
    { key: 'mode', label: 'Encryption', type: 'choice', start: 'starttls', options: [['starttls', 'STARTTLS, usually port 587'], ['ssl', 'TLS, usually port 465'], ['insecure', 'None, usually port 25']] }, { key: 'port', label: 'Port', type: 'number', start: 587 },
    text('user', 'Username', { optional: true }), secret('pass', 'Password', { optional: true, about: 'Many providers need an app password here, not your normal one.' }), text('from', 'From', { need: 'Enter the address it is sent from.', test: /^[^\s@,<>]+@[^\s@,<>]+$/, wrong: 'Enter one email address' }), text('to', 'To', { need: 'Enter the address it is sent to.', about: 'Separate several with commas.', test: /^[^\s@,<>]+@[^\s@,<>]+(\s*,\s*[^\s@,<>]+@[^\s@,<>]+)*$/, wrong: 'Enter email addresses, separated by commas' }), LOCAL, LOOSE],
    url: f => `mailto${f.mode === 'insecure' ? '' : 's'}://${f.user ? `${enc(f.user)}${f.pass ? ':' + enc(f.pass) : ''}@` : ''}${f.host}:${f.port}/?smtp=${f.host}&mode=${f.mode}&from=${enc(f.from)}&to=${enc(items(f.to).join(','))}&format=text${loose(f)}`, place: f => f.to, host: f => f.host },
  { id: 'gotify', name: 'Gotify', fields: [server('https://gotify.example.com'), secret('token', 'Application token', { need: 'Enter the application token.', test: /^[\w.-]+$/, wrong: 'That token has characters that don\'t belong there', about: 'In Gotify, under Apps.' }), LOCAL, LOOSE],
    url: f => { const w = web(f.server); return `gotify${w.s}://${w.at}${w.path}/${f.token}?${loose(f).slice(1)}`; } },
  { id: 'teams', name: 'Microsoft Teams', fields: [webhook('Webhook address', 'In Teams: Workflows, "Post to a channel when a webhook request is received".', /^https:\/\/[\w.-]+\.(?:logic\.azure|(?:power|apps)platform)\.[^/]+\/.*workflows\/.+\/triggers\/manual\/paths\/invoke\/?\?.*sig=/, 'https://….powerplatform.com:443/…/workflows/…/invoke?…')],
    url: f => f.webhook },
  { id: 'googlechat', name: 'Google Chat', fields: [webhook('Webhook address', 'In Google Chat: the space\'s menu, Apps and integrations, Webhooks.', /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[^/]+\/messages\?.*key=/, 'https://chat.googleapis.com/v1/spaces/…')],
    url: f => f.webhook },
  { id: 'mattermost', name: 'Mattermost', fields: [webhook('Webhook address', 'In Mattermost: Integrations, Incoming Webhooks.', /^https?:\/\/[^/?#]+(?:\/[^?#]*)?\/hooks\/\w+\/?$/, 'https://mattermost.example.com/hooks/…'), LOCAL, LOOSE],
    url: f => { const w = web(f.webhook, 'webhook'), i = w.path.lastIndexOf('/hooks/'); return `mmost${w.s}://${w.at}${w.path.slice(0, i)}/${w.path.slice(i + 7)}?image=no${loose(f)}`; } },
  { id: 'matrix', name: 'Matrix', fields: [server('https://matrix.example.com'), secret('token', 'Access token', { need: 'Enter the access token.', about: 'Of the account that sends the alerts. In Element: All settings, Help & About.' }), text('room', 'Room', { need: 'Enter the room.', placeholder: '#alerts:example.com', test: /^[#!][^\s/?]+$/, wrong: 'A room starts with # or !', about: 'Its address or its internal ID. The account must be able to join it. Alerts are not end-to-end encrypted.' }), LOCAL, LOOSE],
    url: f => { const w = web(f.server); return `matrix${w.s}://${enc(f.token)}@${w.at}/${enc(f.room)}?e2ee=no&discovery=no&hsreq=no&image=no${loose(f)}`; }, place: f => f.room },
  { id: 'signal', name: 'Signal', fields: [server('http://192.168.1.20:8080', { about: 'Signal has no service of its own for this. It takes a server with signal-cli-rest-api.' }), text('from', 'From number', { need: 'Enter the number that is registered there.', placeholder: '+15550100000', check: v => (phone(v) ? '' : 'Enter a phone number with its country code') }), text('to', 'To numbers', { need: 'Enter at least one number.', about: 'With the country code. Separate several with commas.', check: v => (items(v).every(phone) ? '' : 'Enter phone numbers with their country codes, separated by commas') }), LOCAL, LOOSE],
    url: f => { const w = web(f.server); return `signal${w.s}://${w.at}/${enc(digits(f.from))}/${items(f.to).map(x => enc(digits(x))).join('/')}?${loose(f).slice(1)}`; }, place: f => f.to },
  { id: 'homeassistant', name: 'Home Assistant', fields: [server('http://192.168.1.20:8123'), secret('token', 'Long-lived access token', { need: 'Enter an access token.', test: /^[\w.-]+$/, wrong: 'That token has characters that don\'t belong there', about: 'In Home Assistant: your profile, Security.' }), text('service', 'Notify service', { optional: true, placeholder: 'mobile_app_phone', test: /^(notify\.)?\w+$/, wrong: 'Enter a name such as mobile_app_phone', about: 'Sends to a phone or group. Without it, the alert appears in Home Assistant itself.' }), LOCAL, LOOSE],
    url: f => { const w = web(f.server); return `hassio${w.s}://${w.at.includes(':') ? w.at : `${w.at}:${w.s ? 443 : 80}`}/${f.service ? f.service.replace(/^notify\./, '') : ''}?accesstoken=${f.token}${w.path ? `&prefix=${enc(w.path)}` : ''}${loose(f)}`; } },
  { id: 'pushbullet', name: 'Pushbullet', fields: [secret('token', 'Access token', { need: 'Enter your access token.', test: /^[\w.-]+$/, wrong: 'That token has characters that don\'t belong there', about: 'On pushbullet.com, under Settings, Account.' })], url: f => `pbul://${f.token}` },
  { id: 'webhook', name: 'Webhook', fields: [secret('webhook', 'Address', { need: 'Enter the address.', placeholder: 'https://example.com/hook', about: 'Gets a POST request with JSON: title, message and type.' }), secret('auth', 'Authorization header', { optional: true, placeholder: 'Bearer …' }), LOCAL, LOOSE],
    url: f => { const w = web(f.webhook, 'webhook'); return `json${w.s}://${w.at}${w.path || '/'}?${[...[...w.query].map(([k, v]) => `-${enc(k)}=${enc(v)}`), ...(f.auth ? [`%2BAuthorization=${enc(f.auth)}`] : [])].join('&')}${loose(f)}`; }, place: f => web(f.webhook, 'webhook').host },
  { id: 'custom', name: 'Custom (Apprise URL)', fields: [secret('url', 'Apprise URL', { need: 'Enter an Apprise URL.', placeholder: 'service://…', test: /^[a-z][a-z0-9]*:\/\/\S+$/i, wrong: 'An Apprise URL looks like service://token/target, without spaces', about: 'Anything Apprise supports, with all its options.', link: 'https://github.com/caronc/apprise/wiki' }), { ...LOCAL, about: 'Only for a server at home that the URL names by hostname: its address there. It is then reached directly, also while the VPN is down.' }],
    url: f => f.url, place: f => f.url.split(':')[0] },
];
const kindOf = id => KINDS.find(k => k.id === id);
// Which host the gateway connects to, as far as it is known. For a custom URL only an IP address is certain to be one.
function hostOf(k, f) {
  if (k.host) return k.host(f);
  if (k.id === 'custom') return [/^[a-z0-9]+:\/\/(?:[^@/?]*@)?([\d.]+)(?=[:/?]|$)/i, /[?&]smtp=([\d.]+)(?=&|$)/i].map(re => (re.exec(f.url) || [])[1]).reverse().find(x => x && net.isIPv4(x)) || '';
  const v = f.server || (k.fields.some(x => x === LOCAL) ? f.webhook : ''); return v ? web(v).host : '';
}
// The address at home it is reached at, or '' for a service on the internet, which is only reached through the VPN.
const local = (k, f) => f.ip || (h => (net.isIPv4(h) && !L.isPublic(h) ? h : ''))(hostOf(k, f));

// Checks what a form or a file says. old: the fields it had, because a secret left blank keeps its value.
function clean(b, old = {}) {
  const name = typeof b.name === 'string' ? b.name.trim() : ''; if (!name || name.length > 60 || /[\x00-\x1f]/.test(name)) throw bad('name', 'Give it a name of up to 60 characters');
  const k = kindOf(b.kind); if (!k) throw bad('kind', 'Choose a service from the list');
  const events = EVENTS.filter(e => Array.isArray(b.events) && b.events.includes(e)); if (!events.length) throw bad('events', 'Choose at least one thing to be told about');
  const f = {}, given = b.fields || {};
  for (const x of k.fields) {
    let v = given[x.key];
    if (x.type === 'yes') { if (v === true) f[x.key] = true; continue; }
    if (x.type === 'number') { v = Number(v === undefined || v === '' ? x.start : v); if (!L.portOk(v)) throw bad(x.key, 'Enter a port from 1 to 65535'); f[x.key] = v; continue; }
    if (x.type === 'choice') { v = v || x.start; if (!x.options.some(o => o[0] === v)) throw bad(x.key, 'Choose one of the options'); f[x.key] = v; continue; }
    if (v !== undefined && (typeof v !== 'string' || v.length > 2000 || /[\x00-\x1f]/.test(v))) throw bad(x.key, 'That is too long or has invalid characters');
    v = (v || '').trim(); if (!v && x.type === 'secret' && !(Array.isArray(b.forget) && b.forget.includes(x.key))) v = old[x.key] || '';
    if (!v) { if (x.optional) continue; throw bad(x.key, x.need); }
    const wrong = x.check ? x.check(v) : x.test && !x.test.test(v) ? x.wrong : ''; if (wrong) throw bad(x.key, wrong); f[x.key] = v;
  }
  if (f.ip && (!net.isIPv4(f.ip) || L.isPublic(f.ip) || f.ip.startsWith('127.'))) throw bad('ip', 'Enter an IP address on your local networks, such as 192.168.1.20');
  k.url(f, k); const h = hostOf(k, f); // throws if an address in it is wrong
  if (h && !f.ip && !net.isIPv4(h) && (!h.includes('.') || /\.(local|lan|home|internal|localdomain|arpa)\.?$/i.test(h))) throw bad('ip', `"${h}" is a name that only your home network knows. Enter its local IP address too`);
  return { name, kind: k.id, events, fields: f };
}
const job = (kind, f) => { const k = kindOf(kind); return { url: k.url(f, k).replace(/\?$/, ''), ip: f.ip || '' }; };
const place = (kind, f) => { const k = kindOf(kind); return k.place ? k.place(f) : hostOf(k, f); };
const shown = (kind, f) => Object.fromEntries(kindOf(kind).fields.filter(x => x.type !== 'secret' && f[x.key] !== undefined).map(x => [x.key, f[x.key]]));
const kept = (kind, f) => kindOf(kind).fields.filter(x => x.type === 'secret' && f[x.key]).map(x => x.key);
// Takes everything secret out of a text, such as an error that repeats an address.
function hush(kind, f, t) { for (const x of [job(kind, f).url, ...kept(kind, f).map(k => f[k])]) for (const v of [x, enc(x)]) if (v.length > 3) t = t.split(v).join('…'); return t; }
const forms = () => KINDS.map(k => ({ id: k.id, name: k.name, fields: k.fields.map(({ test, wrong, check, ...x }) => x) }));
module.exports = { EVENTS, KINDS, clean, job, local: (kind, f) => local(kindOf(kind), f), place, shown, kept, hush, forms };
