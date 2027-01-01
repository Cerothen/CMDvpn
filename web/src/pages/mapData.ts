/** What the map shows: clients, groups and VPNs, the wires between them, and where each one is drawn. */
import type { Client, Status, Vpn } from '../app/api';
import { say } from '../app/gateway';
import { time } from '../app/format';
import { t } from '../i18n';
import { accessText } from './Access';

/** use: traffic can go this way now. ready: connected and waiting. wait: connecting. bad: doesn't work. idle: nothing there now. */
export type Look = 'use' | 'ready' | 'wait' | 'bad' | 'idle';
/** word: the look in words. about: more, for the one that is chosen. */
export interface Node { key: string; kind: 'client' | 'group' | 'vpn'; id: string; name: string; look: Look; word: string; about: string }
export interface Wire { from: string; to: string; look: Look }
export interface MapData { nodes: Node[]; wires: Wire[] }

/** An ordered choice of VPNs. now: the one it uses or connects to, or blank. */
export interface Route { id: string; name: string; vpns: string[]; now: string; state: 'connected' | 'connecting' | 'down' }
/** Who may use which VPNs. The only part that knows how the gateway reports it. A client goes to a route or to a single VPN. */
export interface Plan { routes: Route[]; to: (c: Client) => { route: string } | { vpn: string }; up: Record<string, 'connected' | 'connecting'> }
export function planOf(s: Status): Plan {
  const now = s.profiles.find((p) => p.current)?.id ?? '', order = s.ranking.map((r) => r.id);
  const vpns = s.profiles.filter((p) => p.enabled).map((p) => p.id);
  if (s.settings.order === 'best') vpns.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const up: Plan['up'] = {};
  if (s.spare?.id && s.spare.state !== 'none') up[s.spare.id] = s.spare.state === 'ready' ? 'connected' : 'connecting';
  if (now && (s.state === 'connected' || s.state === 'connecting')) up[now] = s.state;
  return { routes: [{ id: '', name: t('map.everyVpn'), vpns, now, state: now ? up[now] ?? 'down' : 'down' }], to: () => ({ route: '' }), up };
}

const COLUMN = { client: 0, group: 1, vpn: 2 };

export function mapOf(s: Status, plan: Plan = planOf(s)): MapData {
  const vpn = new Map(s.profiles.map((p) => [p.id, p])), route = new Map(plan.routes.map((r) => [r.id, r]));
  const wanted = s.clients.map((c) => [c, plan.to(c)] as const), alone = new Set(wanted.flatMap(([, x]) => ('vpn' in x ? [x.vpn] : [])));
  /** The VPNs that carry clients, or would. The others are only connected. */
  const used = new Set([...plan.routes.map((r) => r.now), ...alone]);
  const vpnLook = (v: Vpn): [Look, string, string?] => {
    if (!v.enabled) return ['bad', t('map.switchedOff')];
    if (!s.enabled) return ['idle', t('state.vpnOff')];
    const up = plan.up[v.id];
    if (up === 'connected') return used.has(v.id) ? ['use', t('common.inUse')] : ['ready', t('map.standingBy'), t('map.connectedAndReady')];
    if (up) return ['wait', t('common.connecting')];
    if (v.quota?.full) return ['bad', t('common.dataLimitReached'), t('map.usedAgain', { to: time(v.quota.to) })];
    if (v.result && !v.result.ok) return ['bad', t('common.failed'), say(v.result.error ?? '')];
    return ['idle', t('map.notConnected')];
  };
  const shown = s.profiles.filter((p) => p.enabled || alone.has(p.id)), looks = new Map(shown.map((p) => [p.id, vpnLook(p)]));
  const routeLook = (r: Route): Look => (!s.enabled || r.state === 'down' ? 'bad' : r.state === 'connected' ? 'use' : 'wait');
  const targetLook = (x: { route: string } | { vpn: string }): Look => {
    if ('route' in x) { const r = route.get(x.route); return r ? routeLook(r) : 'bad'; }
    const look = looks.get(x.vpn)?.[0];
    return !s.enabled || !look || look === 'idle' ? 'bad' : look;
  };

  const client = ([c, x]: (typeof wanted)[number]): Node => {
    const base = { key: `client:${c.id}`, kind: 'client' as const, id: c.id, name: c.name };
    if (!c.access.open) return { ...base, look: 'idle', word: t('map.noAccess'), about: accessText(c) ?? '' };
    const look = targetLook(x), r = 'route' in x ? route.get(x.route) : undefined, name = vpn.get('vpn' in x ? x.vpn : r?.now ?? '')?.name ?? '';
    if (look === 'bad') return { ...base, look, word: t('map.blocked'), about: r ? t('map.blockedNoneOf', { group: r.name }) : t('map.blockedOnly', { name }) };
    return { ...base, look, word: look === 'use' ? t('common.connected') : t('common.connecting'), about: look === 'wait' ? t('map.blockedUntil', { name }) : r ? t('map.goesThroughGroup', { name, group: r.name }) : t('map.goesThrough', { name }) };
  };
  const group = (r: Route): Node => {
    const look = routeLook(r), name = vpn.get(r.now)?.name ?? '';
    return { key: `group:${r.id}`, kind: 'group', id: r.id, name: r.name, look, word: look === 'bad' ? t('map.noneWorks') : look === 'wait' ? t('common.connecting') : name, about: [t('n.vpn', { count: r.vpns.length }), look === 'bad' ? t('map.itsClientsAreBlocked') : t(look === 'use' ? 'map.usesNow' : 'map.connectsTo', { name })].join('. ') };
  };
  const one = (v: Vpn): Node => {
    const [look, word, more] = looks.get(v.id)!;
    return { key: `vpn:${v.id}`, kind: 'vpn', id: v.id, name: v.name, look, word, about: [v.server, more].filter(Boolean).join('. ') };
  };

  const wires: Wire[] = [
    ...wanted.filter(([, x]) => ('vpn' in x ? looks.has(x.vpn) : route.has(x.route))).map(([c, x]) => ({ from: `client:${c.id}`, to: 'vpn' in x ? `vpn:${x.vpn}` : `group:${x.route}`, look: c.access.open ? targetLook(x) : 'idle' as Look })),
    ...plan.routes.flatMap((r) => r.vpns.filter((id) => looks.has(id)).map((id) => {
      const look = looks.get(id)![0];
      return { from: `group:${r.id}`, to: `vpn:${id}`, look: id === r.now && s.enabled ? routeLook(r) : look === 'use' ? 'ready' as Look : look === 'wait' ? 'idle' as Look : look };
    })),
  ];
  return { nodes: [...wanted.map(client), ...plan.routes.map(group), ...shown.map(one)], wires };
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
