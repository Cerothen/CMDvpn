'use strict';
// Lanes: the ways out for clients that are bound to a VPN group or to one VPN, beside the default that everyone else uses. A lane is known by
// what its clients have as "via" (see groups.js). Each uses one VPN at a time, and lanes that want the same VPN share its tunnel, also with
// the default. Whatever happens here, a client only ever gets into a VPN of its own lane: lib.js marks what it sends, and a mark without a
// tunnel leads nowhere. So a lane that has no VPN blocks its clients, and nothing here has to remember to do that.
// The lane of a pool uses several VPNs at once: "vpn", as any other, and those in "more". The firewall and the proxies share connections among them.
const G = require('./groups'), { LANE } = require('./lib');

// x: what this needs from the controller. See the call in net.js.
function createLanes(x) {
  const { sys, run, quiet, log, trace, oops, sleep, Stopped } = x, S = sys.second, MIN = 60 * S, now = Date.now;
  const tunnels = new Map(), lanes = new Map(), benched = new Map(); // tunnels: VPN id -> the tunnel beside the default's. benched: VPN id -> { n, until }, could not be kept ready
  let last = LANE.first - 1, loaded = '', applying = Promise.resolve(), timeAt = now();
  class Crowded extends Error {}
  const cfg = () => x.cfg(), vpn = id => cfg().profiles.find(p => p.id === id), nameOf = id => (vpn(id) || {}).name || '', group = l => cfg().groups.find(g => g.id === l.key.slice(2) && l.key[0] === 'g');
  const title = l => l.key[0] === 'g' ? `Group "${(group(l) || {}).name}"` : `The clients of "${nameOf(l.key.slice(2))}"`;
  const pooled = l => { const g = group(l); return g && g.order === 'pool' && x.canPool() ? g : null; }, using = l => [l.vpn, ...l.more].filter(Boolean);
  const list = l => G.members(l.key, cfg().profiles, cfg().groups).filter(x.ready);
  // The tunnel of a VPN, if traffic passes through it now.
  const up = id => { const d = x.live(); if (d && d.id === id && x.state().state === 'connected') return d; const t = tunnels.get(id); return t && t.ready ? t : null; };
  let moving = ''; // the VPN that the default is about to connect or take over from here. Until it has, nothing here may connect it a second time
  const coming = id => { const d = x.live(), s = x.state(); return moving === id || s.state === 'connecting' && (s.current === id || !!d && d.id === id); }; // the default is connecting it
  const going = id => [...x.closing].some(t => t.id === id); // it is being closed, and only connected again after that
  const sinceOf = t => t === x.live() ? x.state().since : t.since;

  // ---- tunnels
  function number() { const used = new Set([...tunnels.values(), x.live()].filter(Boolean).map(t => t.k)); do last = last >= LANE.last ? LANE.first : last + 1; while (used.has(last)); return last; }
  const rulesOf = t => [['fwmark', `${LANE.mark(t.k)}/0x1ffff`], ['from', LANE.from(t.k)], ...(t.dev === 'vpn0' ? [] : [['oif', t.dev]])].map(r => [...r, 'lookup', LANE.table(t.k)]);
  // Gives a tunnel its number, and with it a routing table and an address on "lo". See LANE in lib.js.
  async function plumb(t) {
    if (!t.k) t.k = number(); const tb = LANE.table(t.k); sys.markPath(t.dev);
    await run('ip', ['route', 'replace', x.info().own, 'dev', x.LAN, 'table', tb]); await run('ip', ['route', 'replace', 'default', 'dev', t.dev, 'table', tb]);
    await run('ip', ['addr', 'replace', `${LANE.from(t.k)}/32`, 'dev', 'lo']);
    for (const r of rulesOf(t)) { await quiet('ip', ['rule', 'del', 'pref', '5097', ...r]); await run('ip', ['rule', 'add', 'pref', '5097', ...r]); }
    t.plumbed = true; if (t !== x.live() && tunnels.get(t.id) !== t) { await unplumb(t); throw new Stopped('Interrupted'); } // it went away meanwhile
  }
  async function unplumb(t) {
    if (!t.k) return; t.plumbed = false;
    for (const r of rulesOf(t)) await quiet('ip', ['rule', 'del', 'pref', '5097', ...r]);
    await quiet('ip', ['addr', 'del', `${LANE.from(t.k)}/32`, 'dev', 'lo']); await quiet('ip', ['route', 'flush', 'table', LANE.table(t.k)]);
  }
  // Left over from before a restart of the controller.
  async function sweep() {
    for (const l of JSON.parse(await quiet('ip', ['-j', 'link', 'show']) || '[]')) if (/^vpn[1-9]\d+$/.test(l.ifname)) await quiet('ip', ['link', 'del', l.ifname]);
    for (let i = 0; i < 20000; i++) { try { await run('ip', ['rule', 'del', 'pref', '5097']); } catch { break; } }
    for (const l of JSON.parse(await quiet('ip', ['-j', '-4', 'addr', 'show', 'dev', 'lo']) || '[]')) for (const a of l.addr_info || []) if (x.inNet(a.local, LANE.net)) await quiet('ip', ['addr', 'del', `${a.local}/32`, 'dev', 'lo']);
  }
  const needed = id => [...lanes.values()].some(l => [...using(l), l.trial, l.standby, l.opening].includes(id)), carrying = id => [...lanes.values()].some(l => using(l).includes(id));
  // How many connections there are, which is what a VPN provider counts.
  const used = () => tunnels.size + x.others(), most = () => cfg().maxVpns || Infinity;
  async function makeRoom(forWhom) { // what is only kept ready makes way for what is needed. forWhom: the VPN that needs it
    while (forWhom ? used() >= most() : used() > most()) {
      const t = [...tunnels.values()].find(y => y.id !== forWhom && !carrying(y.id) && ![...lanes.values()].some(l => l.opening === y.id)); if (t) { await remove(t); continue; }
      if (await x.giveUpSpare()) continue;
      // Then the VPNs that only make a pool faster.
      const m = [...tunnels.values()].reverse().find(y => y.id !== forWhom && y.ready && ![...lanes.values()].some(l => l.vpn === y.id || l.opening === y.id)); if (!m) return false;
      for (const l of lanes.values()) l.more = l.more.filter(id => id !== m.id); log(`"${nameOf(m.id)}" is closed and its group goes on with fewer VPNs, because no more may be connected at once`, { level: 'warn' }); await remove(m);
    }
    return true;
  }
  const open = p => { const t = { id: p.id, signature: x.signature(p), ready: false, endpoints: [], fails: 0, dnsFails: 0, since: now() }; t.opening = connect(t, p); t.opening.catch(() => {}); return t.opening; };
  async function connect(t, p) {
    const alive = () => { if (tunnels.get(p.id) !== t || !cfg().enabled) throw new Stopped('Interrupted'); };
    if (used() >= most() && !await makeRoom(p.id)) throw new Crowded(`${most()} VPNs are connected already, which is the maximum you chose`);
    if (tunnels.has(p.id)) throw new Stopped('Interrupted'); tunnels.set(p.id, t);
    try {
      const c = x.parse(p); t.type = c.type; await x.release(p.id); alive(); if (coming(p.id) || going(p.id) || up(p.id)) throw new Stopped('Interrupted'); // the hot spare and speed tests may have it, and the default may have taken it meanwhile
      t.k = number(); t.dev = `vpn${t.k}`; t.slot = `-g${t.k}`; t.endpoints = await x.servers(c); alive();
      await apply(); await x.routeTo(t.endpoints); const token = await x.startTunnel(p, c, t.endpoints, t.slot, t.dev);
      const s = token ? await x.waitOpenvpn(token, alive, t.slot) : {}; alive(); await plumb(t); t.gateway = s.gateway || ''; t.choices = x.dnsChoices(c, s.dns || '', t); Object.assign(t, { dns: t.choices[0].ip, source: t.choices[0].source }); await apply();
      let ok = false; for (let i = 0; i < 5 && !ok; i++) { alive(); ok = await sys.healthy(LANE.from(t.k)); if (!ok) await sleep(1); } alive(); if (!ok) throw new Error('No traffic gets through this VPN');
      ok = false; for (let i = 0; i < 2 && !ok; i++) { alive(); ok = await pickDns(t); } alive(); if (!ok) throw new Error('DNS does not work through this VPN');
      const who = await see(t); alive(); Object.assign(t, { ready: true, since: now() }); x.noteIp(p.id, who.ip, who.loc, true); x.noteVpn(p.id, 'connects'); x.result(p.id, { ok: true }); benched.delete(p.id);
      log(`Connected to "${p.name}" beside the default${t.ip ? `, public IP ${t.ip}` : ''}`); return t;
    } catch (e) { if (tunnels.get(p.id) === t) await remove(t); throw e; } finally { t.opening = null; }
  }
  const see = async t => { const who = await sys.publicIp(LANE.from(t.k)).catch(() => sys.publicIp(LANE.from(t.k))).catch(() => ({ ip: '', loc: '' })); if (who.ip) Object.assign(t, { ip: who.ip, country: who.loc }); return who; };
  // Closes a tunnel. Its server stays allowed until it is gone, or its last packets would run into the backup block. One that is no longer here is
  // being closed already, or is the default's now and has to stay.
  async function remove(t) {
    if (tunnels.get(t.id) !== t) return; tunnels.delete(t.id); x.closing.add(t); x.tally(t, t.dev);
    await apply().catch(oops); if (t.slot) await x.stopOpenvpn(t.slot); if (t.dev && sys.iface(t.dev)) await quiet('ip', ['link', 'del', t.dev]);
    await unplumb(t); x.closing.delete(t); await x.dropRoutes(t); await apply().catch(oops);
  }
  async function answers(t, server) { const r = sys.resolver([server], 2000, LANE.from(t.k)); try { await Promise.any(['example.com', 'cloudflare.com'].map(async n => { if (!(await r.resolve4(n)).length) throw new Error('empty'); })); return true; } catch { return false; } }
  async function pickDns(t) {
    const ok = await Promise.all(t.choices.map(c => answers(t, c.ip))), best = t.choices[ok.indexOf(true)]; if (!best) return false;
    t.dnsFails = 0; t.dnsBack = now() + 5 * MIN; if (best.ip !== t.dns) { Object.assign(t, { dns: best.ip, source: best.source }); await apply(); } return true;
  }
  async function check(t) { // the same as for the default, see checkDns() in net.js
    const gone = () => tunnels.get(t.id) !== t || !t.ready; if (!sys.iface(t.dev)) return lost(t, 'the tunnel closed');
    const ok = await sys.healthy(LANE.from(t.k)); if (gone()) return; if (!ok) { if (++t.fails >= 3) await lost(t, 'it stopped passing traffic'); return; } t.fails = 0;
    const heard = await answers(t, t.dns); if (gone()) return; if (heard) { t.dnsFails = 0; if (t.dns !== t.choices[0].ip && now() >= t.dnsBack) await pickDns(t); return; }
    if (++t.dnsFails < 3) return; const was = t.dns; if (!await pickDns(t)) { if (!gone()) await lost(t, 'its DNS stopped working'); } else if (t.dns !== was) log(`DNS server ${was} stopped answering. Using ${t.dns} through "${nameOf(t.id)}"`, { level: 'warn' });
  }
  async function lost(t, why) {
    const carried = carrying(t.id), cut = x.testing() === t.id, alone = [...lanes.values()].some(l => using(l).includes(t.id) && !using(l).some(id => id !== t.id && up(id)));
    log(`"${nameOf(t.id)}" dropped: ${why}.${alone ? ' Its clients are blocked until their next VPN works' : carried ? ' The other VPNs of its group take over' : ''}`, { level: 'warn' });
    x.result(t.id, { ok: false, error: why }); if (carried && !cut) { x.noteVpn(t.id, 'drops'); x.recordDrop(t.id, why); } else if (!carried) bench(t.id); // cut: by the leak test, which is no fault of the VPN
    for (const l of lanes.values()) if (using(l).includes(t.id)) { l.tries.set(t.id, { n: 0, until: now() + 15 * S }); if (!leave(l, t.id)) l.lost = why; if (cut) continue; if (l.why === 'failback' && now() - l.since < 60 * MIN) l.strikes.set(t.id, (l.strikes.get(t.id) || 0) + 1); else l.strikes.delete(t.id); }
    await remove(t); poke();
  }
  // Takes a VPN out of a pool. Says whether that is all there is to do: without another one that works, the lane needs a new one.
  function leave(l, id) {
    const rest = l.more.filter(y => y !== id); if (l.vpn !== id) { l.more = rest; return true; }
    const next = rest.find(up); if (!next) return false; l.vpn = next; l.more = rest.filter(y => y !== next); return true;
  }
  const bench = id => { const n = (benched.get(id) || { n: 0 }).n; benched.set(id, { n: n + 1, until: now() + Math.min(360, 10 * 2 ** n) * MIN }); }, rests = id => (benched.get(id) || { until: 0 }).until > now();

  // ---- lanes
  const fresh = key => ({ key, vpn: '', state: 'connecting', since: now(), error: '', retryAt: 0, rounds: 0, busy: false, opening: '', more: [], weights: new Map(), slots: { as: '', ids: [] }, tries: new Map(), trial: '', standby: '', better: null, ripe: 0, next: 0, due: 0, lost: '', why: '', strikes: new Map(), outage: 0, told: new Map(), tried: [], heard: '', kept: '' }); // told, heard, kept: what the activity page knows already
  const ordered = (l, all) => { const g = group(l); return g && g.order === 'best' ? x.rank(all, g.by).map(r => r.p) : all; };
  // Which to try, in order. After a drop the next ones come first, and among those the ones that are connected already.
  function queue(l, was) {
    const all = ordered(l, list(l)), i = all.findIndex(p => p.id === was); if (i < 0) return all;
    const turned = l.lost ? [...all.slice(i + 1), ...all.slice(0, i + 1)] : [all[i], ...all.filter((_, j) => j !== i)]; // not lost: its tunnel was only closed, such as when the default left it
    return l.lost ? [...turned.slice(0, -1).filter(p => up(p.id)), ...turned.slice(0, -1).filter(p => !up(p.id)), turned.at(-1)] : turned;
  }
  async function hold(p) { // makes sure that the VPN has a tunnel which a lane can use
    for (let i = 0; i < 200; i++) {
      const t = up(p.id); if (t) { if (!t.plumbed) await plumb(t); return; }
      if (coming(p.id) || going(p.id)) { await sleep(0.3); continue; } const o = tunnels.get(p.id); if (o && !o.opening) { await remove(o); continue; }
      try { await (o ? o.opening : open(p)); } catch (e) { if (!(e instanceof Stopped && (coming(p.id) || going(p.id) || up(p.id)))) throw e; } // the default has it, so it is shared
    }
    throw new Error('The VPN did not connect in time');
  }
  async function seek(l, was = '') {
    l.busy = true; l.tried = []; let crowded = '';
    try {
      for (const p of queue(l, was)) {
        if (lanes.get(l.key) !== l || !cfg().enabled) return; if (!x.ready(p) || !list(l).includes(p)) continue; l.opening = p.id;
        try { await hold(p); if (lanes.get(l.key) !== l) return; if (!up(p.id)) continue; await take(l, p, was && was !== p.id ? 'failover' : 'start', was); return; } catch (e) {
          if (e instanceof Crowded) { crowded = e.message; continue; } if (e instanceof Stopped) { if (!cfg().enabled) return; continue; }
          x.noteVpn(p.id, 'fails'); x.result(p.id, { ok: false, error: e.message }); (l.told.get(p.id) === e.message ? trace : log)(`"${p.name}" failed: ${e.message}`, l.told.get(p.id) === e.message ? 'warn' : { level: 'warn' }); l.told.set(p.id, e.message); l.tried.push(`"${p.name}" was tried before and failed: ${e.message}`); l.error = `"${p.name}": ${e.message}`;
        }
      }
      l.retryAt = now() + (crowded ? 10 : Math.min(300, 15 * 2 ** l.rounds++)) * S; if (crowded) l.error = crowded; block(l);
    } finally { l.busy = false; l.opening = ''; }
  }
  function block(l) { // says so. The clients are blocked already, because their lane has no tunnel
    if (l.state === 'blocked') return; Object.assign(l, { state: 'blocked', since: now() }); l.outage ||= now(); const n = clientsOf(l).length;
    log(`${title(l)}: none of its VPNs is available. Traffic of its clients stays blocked`, { level: 'error', list: x.field(G.members(l.key, cfg().profiles, cfg().groups), by(l)) }); x.announce('down', 'failure', `${title(l)} has no VPN`, `None of its VPNs is available, so ${n === 1 ? 'its client has' : `its ${n} clients have`} no internet. The gateway keeps trying.${l.error ? `\nLast error: ${l.error}` : ''}`);
  }
  const by = l => { const g = group(l); return g && g.order === 'best' ? g.by : ''; };
  const reason = (l, why, was, dropped) => why === 'failback' ? 'It works again and is higher in the list' : why === 'better' ? `It was at least ${cfg().speed.slower}% better than "${nameOf(was)}"` : dropped ? `"${nameOf(was)}" dropped: ${dropped}` : was && was !== l.vpn ? `"${nameOf(was)}" can no longer be used` : 'Its clients need a VPN';
  async function take(l, p, why, before = l.vpn) {
    const was = l.vpn, dropped = l.lost, set = pooled(l) ? inOrder(l, [p.id, ...using(l)]).slice(0, pooled(l).many) : [p.id]; Object.assign(l, { vpn: set[0], more: set.slice(1), state: 'connected', since: now(), error: '', retryAt: 0, rounds: 0, trial: '', better: null, ripe: 0, next: now() + cfg().failback.every * MIN, due: 0, lost: '', why });
    await apply(); l.heard = l.kept = ''; l.told.clear(); const tried = l.tried; l.tried = [];
    log(`${title(l)} uses "${p.name}"`, { why: [reason(l, why, before, dropped), group(l) && (by(l) ? x.RULES[by(l)] : 'VPNs are used in the order of the list'), ...tried], list: group(l) && x.field(G.members(l.key, cfg().profiles, cfg().groups), by(l)) });
    if (l.outage) { x.announce('down', 'success', `${title(l)} has a VPN again`, `"${p.name}" is connected.`); l.outage = 0; } else if (why !== 'start' && (was !== p.id || dropped)) x.announce('switch', 'warning', `${title(l)} switched to "${p.name}"`, dropped ? `The one before dropped: ${dropped}.` : why === 'failback' ? 'It works again and is higher in the list.' : 'It is clearly better.');
  }
  async function shift(l, p, why) { // to a better VPN. The one in use stays until the other works, so nobody is blocked in between
    l.busy = true; l.opening = p.id;
    try { await hold(p); if (lanes.get(l.key) === l && up(p.id) && list(l).includes(p)) await take(l, p, why); } catch (e) { if (e instanceof Stopped) return; if (!(e instanceof Crowded)) { bench(p.id); x.result(p.id, { ok: false, error: e.message }); } l.better = null; l.next = now() + cfg().failback.every * MIN; } finally { l.busy = false; l.opening = ''; }
  }
  const inOrder = (l, ids) => { const all = G.members(l.key, cfg().profiles, cfg().groups).map(p => p.id); return [...new Set(ids)].filter(id => all.includes(id)).sort((a, b) => all.indexOf(a) - all.indexOf(b)); };
  // Brings a pool up to the number of VPNs that was chosen, one after the other. Returns true once it is complete.
  function gather(l, all) {
    const g = pooled(l), n = g ? g.many : 1, t = now(), more = l.more.filter(id => id !== l.vpn && all.some(p => p.id === id) && (up(id) || coming(id))).slice(0, n - 1); l.more = more; if (!g) return true;
    const had = l.weights, want = G.weigh(x.speeds(all.filter(p => using(l).includes(p.id)))); // small changes in speed don't count, or websites would change VPN all the time
    if (want.size !== had.size || [...want].some(([id, w]) => !had.has(id) || w / had.get(id) > 1.3 || w / had.get(id) < 0.75)) l.weights = want;
    if (more.length >= n - 1) return true; if (l.trying) return false;
    const failed = id => { const r = x.resultOf(id); return !!r && !r.ok && t - r.t < 15 * S; }; // such as when it dropped as the default's
    const p = all.find(y => !using(l).includes(y.id) && (up(y.id) || !((l.tries.get(y.id) || { until: 0 }).until > t) && !failed(y.id))); if (!p) return !all.some(y => !using(l).includes(y.id)); if (used() >= most() && !up(p.id)) return true;
    l.trying = true; l.opening = p.id; let soon = true;
    hold(p).then(async () => {
      if (lanes.get(l.key) !== l || !l.vpn || !pooled(l) || l.more.length >= pooled(l).many - 1 || using(l).includes(p.id) || !up(p.id) || !list(l).includes(p)) return;
      l.more = inOrder(l, [...l.more, p.id]); l.tries.delete(p.id); l.told.delete(p.id); l.weights = new Map(); gather(l, list(l)); await apply(); log(`${title(l)} also uses "${p.name}"`, { why: [`It uses ${pooled(l).many} VPNs at once`] });
    }).catch(e => {
      if (up(p.id)) { soon = false; return trace(`"${p.name}" could not be shared yet: ${e.message}`, 'warn'); } // it is connected, so this says nothing about the VPN
      if (e instanceof Stopped || e instanceof Crowded) return; const k = (l.tries.get(p.id) || { n: 0 }).n; l.tries.set(p.id, { n: k + 1, until: now() + Math.min(300, 15 * 2 ** k) * S });
      x.noteVpn(p.id, 'fails'); x.result(p.id, { ok: false, error: e.message }); (l.told.get(p.id) === e.message ? trace : log)(`"${p.name}" failed: ${e.message}`, l.told.get(p.id) === e.message ? 'warn' : { level: 'warn' }); l.told.set(p.id, e.message);
    }).finally(() => { l.trying = false; if (l.opening === p.id) l.opening = ''; if (soon) poke(); });
    return false;
  }
  const tryOut = (l, p) => { if (used() >= most() && !up(p.id)) return; l.opening = p.id; l.trying = true; hold(p).catch(e => { if (!(e instanceof Stopped) && !(e instanceof Crowded)) { bench(p.id); x.result(p.id, { ok: false, error: e.message }); } }).finally(() => { l.trying = false; if (l.opening === p.id) l.opening = ''; }); };
  // While its VPN works: keeps the next one ready, and looks for a better one.
  function improve(l, all) {
    const full = gather(l, all), g = group(l); if (!g || l.trying || !full) return; const c = cfg(), f = c.failback, t = now(), best = g.order === 'best', set = using(l), low = inOrder(l, set).at(-1); // low: the one that makes way for a better one
    const next = g.spare ? ordered(l, all).find(p => !set.includes(p.id) && (up(p.id) || !rests(p.id))) : null; l.standby = next ? next.id : ''; if (next && !up(next.id) && !coming(next.id)) return tryOut(l, next);
    if (l.kept !== l.standby) { l.kept = l.standby; if (next) log(`${title(l)} keeps "${next.name}" ready as its hot spare`, { kind: 'spare', why: [`It is the next one after "${nameOf(low)}"`, best ? x.RULES[g.by] : 'VPNs are used in the order of the list'], list: x.field(G.members(l.key, c.profiles, c.groups), by(l)) }); }
    if (best) {
      const r = x.rank(all, g.by), top = r[0], mine = r.find(y => y.p.id === l.vpn); l.trial = '';
      if (!top || !mine || !mine.score || top.p.id === l.vpn || rests(top.p.id) || mine.score >= top.score * (1 - c.speed.slower / 100)) { l.better = null; return; }
      if (!l.better || l.better.id !== top.p.id) { l.better = { id: top.p.id, at: t + c.speed.delay * MIN }; log(`${title(l)} may switch to "${top.p.name}"`, { why: [`It is at least ${c.speed.slower}% better than "${nameOf(l.vpn)}"`, `It is used if that is still so in ${c.speed.delay} minutes`], list: x.field(G.members(l.key, c.profiles, c.groups), by(l)) }); } if (t >= l.better.at) void shift(l, top.p, 'better'); return;
    }
    const i = all.findIndex(p => p.id === low), above = (f.to === 'first' ? all.slice(0, Math.min(set.length, i)) : all.slice(0, i)).filter(p => !set.includes(p.id)); if (f.mode === 'off' || !above.length) { l.trial = ''; return; }
    if (f.mode === 'daily') { l.due ||= x.daily(f.at); if (t < l.due) return; if (t > l.due + (f.wait + 1) * 60 * MIN) { l.due = x.daily(f.at); l.trial = ''; l.ripe = 0; return; } }
    const p = above.find(y => up(y.id)); // one that works is kept connected until it has worked long enough
    if (!p) { l.trial = ''; l.ripe = 0; if (t < l.next) return; l.next = t + f.every * MIN; const y = above.find(z => !rests(z.id)); if (y) { l.trial = y.id; tryOut(l, y); } return; }
    if (l.heard !== p.id) { l.heard = p.id; log(`"${p.name}" works again`, { why: [`It is higher in the list than "${nameOf(low)}"`] }); }
    l.trial = p.id; const n = l.strikes.get(p.id) || 0, last = Math.min(1440, (n ? Math.max(f.after, 5) : f.after) * 2 ** n) * MIN; if (f.mode !== 'daily' && t - sinceOf(up(p.id)) < last) { l.ripe = 0; return; }
    l.ripe ||= t; const q = (up(low) || {}).quietFrom; if (f.wait && !(q && t - q >= 2 * MIN) && t - l.ripe < f.wait * 60 * MIN) return; void shift(l, p, 'failback');
  }
  const clientsOf = l => cfg().clients.filter(c => x.viaOf(c) === l.key && x.allowed(c));
  let ticking = false, again = false; const poke = () => { again = true; if (!ticking) void tick(); };
  async function tick() {
    if (ticking || !x.info()) return; ticking = true; again = false;
    try {
      const want = new Set(cfg().enabled ? cfg().clients.filter(c => x.viaOf(c) && x.allowed(c)).map(x.viaOf) : []), t = now(), ms = Math.min(t - timeAt, 60 * S); timeAt = t;
      for (const k of lanes.keys()) if (!want.has(k)) lanes.delete(k); for (const k of want) if (!lanes.has(k)) lanes.set(k, fresh(k));
      for (const y of tunnels.values()) { const p = vpn(y.id); if (!p || !x.isOn(p) || y.signature !== x.signature(p) || !cfg().enabled) { await remove(y); continue; } if (y.ready && carrying(y.id) && ms > 0) x.time(y.id, ms); }
      for (const l of lanes.values()) {
        if (l.busy) continue; const all = list(l);
        if (l.vpn) {
          if (l.more.length && !(all.some(p => p.id === l.vpn) && (up(l.vpn) || coming(l.vpn)))) leave(l, l.vpn); // the others of its pool carry on
          for (const id of l.more) { const y = up(id); if (y && !y.plumbed) await plumb(y).catch(() => {}); }
          const on = up(l.vpn), has = all.some(p => p.id === l.vpn); if (on && on.plumbed && has) { improve(l, all); continue; } if (on && has || has && coming(l.vpn)) { if (on) await plumb(on).catch(() => {}); continue; } // the default is taking it over
          const was = l.vpn, r = x.resultOf(was); if (!l.lost && has && r && !r.ok && t - r.t < 20 * S) l.lost = r.error; Object.assign(l, { vpn: '', more: [], state: 'connecting', since: t, rounds: 0, retryAt: 0 }); if (all.length) void seek(l, was); else { l.error = ''; block(l); } continue;
        }
        if (!all.length) { l.error = ''; block(l); } else if (t >= l.retryAt) void seek(l);
      }
      while (used() > most()) { // the maximum was lowered, or the default needed one more. Those lowest in the list of groups go first
        if (!await makeRoom('') && !await yieldOne()) break; again = true;
      }
      for (const y of [...tunnels.values()]) if (y.ready && !needed(y.id)) await remove(y);
      if (print() !== loaded) await apply();
    } catch (e) { oops(e); } finally { ticking = false; } if (again) setTimeout(() => void tick(), 20);
  }
  // Closes the tunnel of the lane that is lowest in the list of groups. Those of single clients go before those.
  async function yieldOne() {
    const t = [...lanes.values()].sort((a, b) => place(b) - place(a)).map(l => tunnels.get(l.vpn)).find(Boolean); if (!t) return false;
    log(`"${nameOf(t.id)}" is closed, because more VPNs would be connected than the maximum you chose`, { level: 'warn' }); await remove(t); return true;
  }
  const place = l => l.key[0] === 'g' ? cfg().groups.findIndex(g => `g:${g.id}` === l.key) : 1e6;
  let checking = false; async function checks() { if (checking) return; checking = true; await Promise.all([...tunnels.values()].filter(t => t.ready).map(t => check(t).catch(oops))); checking = false; }
  const clocks = [setInterval(() => void tick(), S), setInterval(() => void checks(), 5 * S)];

  // ---- for the firewall and the proxy
  const all = () => [...[x.live()].filter(t => t && t.plumbed), ...[...tunnels.values()].filter(t => t.plumbed)];
  const tunnelsOf = via => { const l = lanes.get(via); return !l || !l.vpn ? [] : using(l).map(up).filter(t => t && t.plumbed); }, tunnelOf = via => tunnelsOf(via)[0] || null;
  // The pools, for the firewall. One without any tunnel isn't here, and its clients have the mark that leads nowhere.
  const pools = () => [...lanes.values()].filter(l => pooled(l) && tunnelsOf(l.key).length).map((l, i) => {
    const on = tunnelsOf(l.key), k = new Map(on.map(t => [t.id, t.k])), who = on.map(t => ({ id: t.id, w: l.weights.get(t.id) || 1 })), as = JSON.stringify(who);
    if (l.slots.as !== as) l.slots = { as, ids: G.slots(who) }; const slots = l.slots.ids.map(id => k.get(id)); // worked out once, as this is asked for each client
    const was = l.ks || new Map(); l.ks = new Map(using(l).map(id => [id, k.get(id) || was.get(id)]).filter(y => y[1])); // remembered, for the moment in which the default takes a tunnel over
    return { key: l.key, n: LANE.pool + i, slots, held: [...l.ks.values()].filter(n => !on.some(t => t.k === n)), sites: pooled(l).sites !== false };
  });
  const rules = () => all().map(t => ({ k: t.k, dev: t.dev, dns: t.dns, own: x.ownDns(t), at: t.since || 0, socks: carrying(t.id) || t.id === x.testing() }));
  const print = () => JSON.stringify([rules(), [...lanes.values()].map(l => [l.key, (tunnelOf(l.key) || {}).k || 0]), pools()]);
  function apply() { return applying = applying.catch(() => {}).then(async () => { const p = print(); await x.apply(); loaded = p; }); }

  // What each VPN of a pool is meant to carry, in percent, and what all its clients move through it now, in bits a second.
  const poolView = l => { const p = pools().find(y => y.key === l.key); return !p ? [] : tunnelsOf(l.key).map(t => ({ id: t.id, share: Math.round(p.slots.filter(k => k === t.k).length / p.slots.length * 100), rate: Math.round(t.rate || 0) })); };
  return {
    lanes, tunnels, up, plumb, unplumb, sweep, used, most, rules, pools, tunnelOf, tunnelsOf, carrying, title, poke, makeRoom, yield: yieldOne,
    // What a client sends is marked with this. No tunnel: the mark that leads nowhere.
    mark: via => !via ? null : LANE.mark((pools().find(p => p.key === via) || {}).n || (tunnelOf(via) || { k: 0 }).k),
    isPool: via => lanes.has(via) && !!pooled(lanes.get(via)), weight: (via, id) => (lanes.get(via) || { weights: new Map() }).weights.get(id) || 1, sites: via => pooled(lanes.get(via)).sites !== false,
    endpoints: () => [...tunnels.values()].flatMap(t => t.endpoints),
    retry() { for (const l of lanes.values()) { l.retryAt = 0; l.rounds = 0; } benched.clear(); poke(); }, // something was changed that may help
    async back(l, id, why) { const p = vpn(id); if (p && l.state === 'connected' && !using(l).includes(id) && !l.busy && lanes.get(l.key) === l) await shift(l, p, why); }, // after a test
    poolVpns: () => [...lanes.values()].filter(l => pooled(l) && tunnelsOf(l.key).length).map(l => [l.key, tunnelsOf(l.key).map(t => t.id)]),
    vpnOf: via => (lanes.get(via) || {}).vpn || '', wanted: id => needed(id),
    // The default is leaving this VPN. If a lane uses it, its tunnel goes on under another name. Says whether it does.
    async adopt(t) {
      if (!cfg().enabled || !t.plumbed || t.dead || !t.movable || !carrying(t.id) || !vpn(t.id) || !x.ready(vpn(t.id)) || tunnels.has(t.id) || t.signature !== x.signature(vpn(t.id))) return false;
      const dev = `vpn${t.k}`; try { await x.rename(t.dev, dev); } catch { return false; }
      t.dev = dev; if (t.type === 'wireguard') t.slot = ''; Object.assign(t, { ready: true, fails: 0, dnsFails: 0, since: now(), ip: x.state().publicIp, country: x.state().country }); tunnels.set(t.id, t); await plumb(t); return true;
    },
    move(id) { moving = id; }, // the default is going to this VPN, or has arrived
    // The default takes over a tunnel from here. What is left to do is giving it the name vpn0.
    release(p) { const t = tunnels.get(p.id); if (!t || !t.ready || t.signature !== x.signature(p)) return null; tunnels.delete(p.id); return t; },
    async gone(id) { for (let i = 0; i < 50 && going(id); i++) await sleep(0.1); },
    async drop(id) { const t = tunnels.get(id); if (t) await remove(t); },
    async replumb() { for (const t of all()) if (t.plumbed) await plumb(t); }, // after something else removed their routes and rules
    async closeAll() { await Promise.all([...tunnels.values()].map(t => remove(t))); },
    devs: () => [...tunnels.values()].map(t => t.dev).filter(Boolean),
    async watch(homeIp) { // for the leak watch: is each tunnel still the only way for its clients?
      const out = []; for (const t of all()) {
        const r = JSON.parse(await quiet('ip', ['-j', '-4', 'route', 'get', '1.1.1.1', 'mark', LANE.mark(t.k)]) || '[]')[0], name = nameOf(t.id); if (!tunnels.has(t.id) && t !== x.live()) continue;
        if (!r || r.dev !== t.dev) { await plumb(t).catch(() => {}); out.push({ name: `Clients of "${name}" are sent to it`, ok: false, detail: `They were sent to ${r ? r.dev : 'nowhere'}, where the kill switch blocks them. It was put right`, leak: false }); continue; }
        if (t !== x.live()) { const was = t.ip, who = await see(t); if (!who.ip || !t.ready) continue; const atHome = who.ip === homeIp; if (!atHome && was !== who.ip) x.noteIp(t.id, who.ip, who.loc); out.push({ name: `Websites see the address of "${name}"`, ok: !atHome, detail: atHome ? `They see your home address ${who.ip}` : who.ip, leak: atHome }); }
      }
      return out;
    },
    groupsView: () => cfg().groups.map(g => { const l = lanes.get(`g:${g.id}`); return { ...g, state: l ? l.state : 'idle', vpn: l && l.state === 'connected' ? l.vpn : '', pool: l && l.state === 'connected' ? poolView(l) : [], standby: l && l.standby && up(l.standby) ? l.standby : '', since: l ? l.since : 0, error: l ? l.error : '' }; }),
    path(c) { const l = lanes.get(x.viaOf(c)); return l && l.state === 'connected' && (up(l.vpn) || l.more.some(up)) ? { state: 'connected', vpn: l.vpn, ...(l.more.length ? { more: l.more.filter(up) } : {}) } : { state: !cfg().enabled || l && l.state === 'blocked' ? 'blocked' : 'connecting', vpn: '' }; },
    views: () => [...tunnels.values()].map(t => ({ id: t.id, dev: t.dev, ready: t.ready, dns: t.dns || '', ip: t.ip || '', spare: !carrying(t.id) })),
    stop() { for (const c of clocks) clearInterval(c); },
  };
}
module.exports = { createLanes };
