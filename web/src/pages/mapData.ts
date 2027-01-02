/** What the map shows: clients, groups and VPNs, the wires between them, and where each one is drawn. */
import type { Client, Status, Vpn, VpnGroup } from '../app/api';
import { say } from '../app/gateway';
import { time } from '../app/format';
import { t } from '../i18n';
import { shares, together } from './Groups';
import { accessText } from './Access';

/** use: traffic can go this way now. ready: connected and waiting. wait: connecting. bad: doesn't work. idle: nothing there now. */
export type Look = 'use' | 'ready' | 'wait' | 'bad' | 'idle';
/** word: the look in words. about: more, for the one that is chosen. */
export interface Node { key: string; kind: 'client' | 'group' | 'vpn'; id: string; name: string; look: Look; word: string; about: string }
export interface Wire { from: string; to: string; look: Look }
export interface MapData { nodes: Node[]; wires: Wire[] }

/** An ordered choice of VPNs. live: those that it sends clients through, or is connecting to. */
interface Route { id: string; name: string; vpns: string[]; live: Map<string, Look>; /** For several at once: how it shares connections. */ pool?: VpnGroup['pool']; look: Look }
const LOOK = { connected: 'use', connecting: 'wait', blocked: 'bad', down: 'bad', stopped: 'bad', off: 'idle', idle: 'idle' } as const;
/** The groups, and one for every VPN if that is the default. */
function routesOf(s: Status): Route[] {
  const on = s.profiles.filter((p) => p.enabled).map((p) => p.id), use = s.settings.use, main = s.enabled ? LOOK[s.state] : 'bad', now = s.profiles.find((p) => p.current)?.id ?? '';
  const live = (...l: [string, Look][]) => new Map(l.filter(([id, look]) => id && (look === 'use' || look === 'wait')));
  const list = s.groups.map((g): Route => {
    // The clients of the default can go another way than the group's own. Without clients of its own, the group does what the default does.
    const own = g.state === 'idle' ? 'idle' : s.enabled ? LOOK[g.state] : 'bad', shared: [string, Look][] = use === g.id ? [[now, main]] : [];
    return { id: g.id, name: g.name, vpns: g.vpns, live: live(...shared, [g.vpn, own], ...(g.pool ?? []).map((x): [string, Look] => [x.id, own])), pool: g.pool ?? [], look: own === 'idle' && shared.length ? main : own };
  });
  if (use) return list;
  const order = s.ranking.map((r) => r.id), place = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
  if (s.settings.order === 'best') on.sort((a, b) => place(a) - place(b));
  return [{ id: '', name: t('map.everyVpn'), vpns: on, live: live([now, main]), look: main }, ...list];
}

const COLUMN = { client: 0, group: 1, vpn: 2 };

export function mapOf(s: Status): MapData {
  const routes = routesOf(s), names = new Map(s.profiles.map((p) => [p.id, p.name])), nameOf = (id: string) => names.get(id) ?? '';
  const aim = (c: Client) => (c.via.startsWith('v:') ? `vpn:${c.via.slice(2)}` : `group:${c.via.slice(2) || s.settings.use}`), alone = new Set(s.clients.map(aim));
  const vpnLook = (v: Vpn): [Look, string, string?] => {
    if (v.link === 'off') return ['bad', t('map.switchedOff')];
    if (!s.enabled) return ['idle', t('state.vpnOff')];
    switch (v.link) {
      case 'connected': return ['use', t('common.inUse')];
      case 'standby': return ['ready', t('map.standingBy'), t('map.connectedAndReady')];
      case 'connecting': return ['wait', t('common.connecting')];
      case 'testing': return ['idle', t('vpns.testingNow')];
      case 'full': return ['bad', t('common.dataLimitReached'), v.quota ? t('map.usedAgain', { to: time(v.quota.to) }) : ''];
      case 'failed': return ['bad', t('common.failed'), v.result && !v.result.ok ? say(v.result.error ?? '') : ''];
      default: return ['idle', t('map.notConnected')];
    }
  };
  const shown = s.profiles.filter((p) => p.enabled || alone.has(`vpn:${p.id}`)), looks = new Map(shown.map((p) => [p.id, vpnLook(p)]));
  const clientLook = (c: Client): Look => (!c.access.open ? 'idle' : s.enabled ? LOOK[c.path.state] : 'bad');

  const client = (c: Client): Node => {
    const base = { key: `client:${c.id}`, kind: 'client' as const, id: c.id, name: c.name }, look = clientLook(c), to = aim(c);
    if (look === 'idle') return { ...base, look, word: t('map.noAccess'), about: accessText(c) ?? '' };
    const group = routes.find((r) => `group:${r.id}` === to)?.name, name = nameOf(c.path.vpn || (to.startsWith('vpn:') ? to.slice(4) : c.via ? '' : s.profiles.find((p) => p.current)?.id ?? ''));
    if (look === 'bad') return { ...base, look, word: t('map.blocked'), about: group !== undefined ? t('map.blockedNoneOf', { group }) : t('map.blockedOnly', { name }) };
    if (look === 'wait') return { ...base, look, word: t('common.connecting'), about: name ? t('map.blockedUntil', { name }) : '' };
    if (c.path.more?.length && group !== undefined) return { ...base, look, word: t('common.connected'), about: t('map.goesThroughSeveral', { group, names: [c.path.vpn, ...c.path.more].map(nameOf).join(', ') }) };
    return { ...base, look, word: t('common.connected'), about: group !== undefined ? t('map.goesThroughGroup', { name, group }) : t('map.goesThrough', { name }) };
  };
  const group = (r: Route): Node => {
    const { look } = r, name = [...r.live.keys()].map(nameOf).join(', '), used = look === 'use' && name;
    const now = look === 'bad' ? t('map.itsClientsAreBlocked') : look === 'idle' ? t('map.noClientUsesIt') : used && (r.pool?.length ?? 0) > 1 ? t('map.sharesAmong', { names: shares(s, r.pool!), speed: together(r.pool!) }) : name ? t(used ? 'map.usesNow' : 'map.connectsTo', { name }) : '';
    return { key: `group:${r.id}`, kind: 'group', id: r.id, name: r.name, look, word: look === 'bad' ? s.enabled ? t('map.noneWorks') : t('state.vpnOff') : look === 'idle' ? t('map.notInUse') : used || t('common.connecting'), about: [t('n.vpn', { count: r.vpns.length }), now].filter(Boolean).join('. ') };
  };
  const one = (v: Vpn): Node => {
    const [look, word, more] = looks.get(v.id)!;
    return { key: `vpn:${v.id}`, kind: 'vpn', id: v.id, name: v.name, look, word, about: [v.server, more].filter(Boolean).join('. ') };
  };

  const ends = new Set([...routes.map((r) => `group:${r.id}`), ...shown.map((p) => `vpn:${p.id}`)]);
  const wires: Wire[] = [
    ...s.clients.filter((c) => ends.has(aim(c))).map((c) => ({ from: `client:${c.id}`, to: aim(c), look: clientLook(c) })),
    ...routes.flatMap((r) => r.vpns.filter((id) => looks.has(id)).map((id) => {
      // What another group uses is there for this one too, but its traffic doesn't go that way.
      const look = looks.get(id)![0], other: Look = look === 'use' ? 'ready' : look === 'wait' ? 'idle' : look;
      return { from: `group:${r.id}`, to: `vpn:${id}`, look: r.live.get(id) ?? other };
    })),
  ];
  return { nodes: [...s.clients.map(client), ...routes.map(group), ...shown.map(one)], wires };
}

/** Only what carries traffic, or should: without the VPNs that wait, groups nobody uses, and clients without access. */
export function inUse({ nodes, wires }: MapData): MapData {
  const open = new Set(nodes.filter((n) => n.kind === 'client' && n.look !== 'idle').map((n) => n.key)), first = wires.filter((w) => open.has(w.from));
  const groups = new Set(first.map((w) => w.to)), rest = wires.filter((w) => groups.has(w.from) && (w.look === 'use' || w.look === 'wait'));
  const keep = new Set([...first, ...rest].flatMap((w) => [w.from, w.to]));
  return { nodes: nodes.filter((n) => keep.has(n.key) || open.has(n.key)), wires: [...first, ...rest] };
}

/** Everything on the way from one node, to the left and to the right of it. */
export function trace({ wires }: MapData, key: string) {
  const on = new Set([key]), lines = new Set<Wire>();
  for (const [here, next] of [['from', 'to'], ['to', 'from']] as const) {
    let edge = [key];
    while (edge.length) edge = wires.filter((w) => edge.includes(w[here])).map((w) => { lines.add(w); on.add(w[next]); return w[next]; });
  }
  return { on, lines };
}

export const ROW = 60, BOX = 50;
const LANE = 18, SPREAD = 720;
/** How wide a column is, in percent. What is left is for the wires. */
export const WIDTH = 28, NARROW = 29;
export const leftOf = (column: number, width: number) => column * (100 - width) / 2;
export interface Drawing { height: number; at: Record<string, { column: number; y: number }>; paths: { wire: Wire; d: string }[] }

/** Puts what belongs together at the same height, so that few wires cross. x is in percent of the width, y in pixels. */
export function layout({ nodes, wires }: MapData, width = WIDTH): Drawing {
  const of = (kind: Node['kind']) => nodes.filter((n) => n.kind === kind), index = (l: string[]) => new Map(l.map((k, i) => [k, i]));
  // A wire from a client straight to a VPN gets a lane of its own between the groups, so that it doesn't seem to go through one.
  const straight = [...new Set(wires.filter((w) => w.from.startsWith('client:') && w.to.startsWith('vpn:')).map((w) => w.to))];
  const middle = index([...of('group').map((n) => n.key), ...straight]), last = middle.size, goal = new Map(wires.map((w) => [w.from, w.to]));
  const clients = of('client').sort((a, b) => (middle.get(goal.get(a.key) ?? '') ?? last) - (middle.get(goal.get(b.key) ?? '') ?? last) || a.name.localeCompare(b.name));
  // First the VPNs that carry clients, each beside the group that uses it, then the others in the order of the groups.
  const live = (x: { look: Look }) => x.look === 'use' || x.look === 'wait';
  const rank = (n: Node) => (live(n) ? 0 : 1000) + Math.min(last, ...wires.filter((w) => w.to === n.key && (live(w) || !live(n))).map((w) => middle.get(w.from) ?? middle.get(n.key) ?? last));
  const places = new Map(of('vpn').map((n, i) => [n.key, [rank(n), i]])), vpns = of('vpn').sort((a, b) => places.get(a.key)![0] - places.get(b.key)![0] || places.get(a.key)![1] - places.get(b.key)![1]);
  const high = [clients.length * ROW, of('group').length * ROW + straight.length * LANE, vpns.length * ROW], height = Math.max(ROW, ...high);
  // A short column is in the middle of a long one, unless that would put it off the screen.
  const top = high.map((h) => (height > SPREAD ? 0 : (height - h) / 2));
  const at: Drawing['at'] = {}, lane: Record<string, number> = {};
  clients.forEach((n, i) => { at[n.key] = { column: COLUMN.client, y: top[0] + i * ROW }; });
  of('group').forEach((n, i) => { at[n.key] = { column: COLUMN.group, y: top[1] + i * ROW }; });
  straight.forEach((k, i) => { lane[k] = top[1] + of('group').length * ROW + i * LANE + LANE / 2; });
  vpns.forEach((n, i) => { at[n.key] = { column: COLUMN.vpn, y: top[2] + i * ROW }; });
  const mid = (k: string) => at[k].y + BOX / 2, left = (c: number) => leftOf(c, width), right = (c: number) => left(c) + width;
  const curve = (x1: number, y1: number, x2: number, y2: number) => `C${(x1 + x2) / 2} ${y1.toFixed(1)} ${(x1 + x2) / 2} ${y2.toFixed(1)} ${x2} ${y2.toFixed(1)}`;
  const paths = wires.filter((w) => at[w.from] && at[w.to]).map((wire) => {
    const a = at[wire.from], x = right(a.column), y = mid(wire.from), end = mid(wire.to), l = a.column === COLUMN.client ? lane[wire.to] : undefined;
    return { wire, d: `M${x} ${y.toFixed(1)}${l === undefined ? curve(x, y, left(at[wire.to].column), end) : `${curve(x, y, left(1), l)}L${right(1)} ${l.toFixed(1)}${curve(right(1), l, left(2), end)}`}` };
  });
  // What works is drawn over what doesn't matter now.
  const over: Look[] = ['idle', 'ready', 'bad', 'wait', 'use'];
  return { height: height - (ROW - BOX), at, paths: paths.sort((a, b) => over.indexOf(a.wire.look) - over.indexOf(b.wire.look)) };
}
