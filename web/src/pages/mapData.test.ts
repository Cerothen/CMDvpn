import { expect, it } from 'vitest';
import type { Client, Status, Vpn, VpnGroup } from '../app/api';
import { inUse, layout, mapOf, trace } from './mapData';

const vpn = (id: string, link: Vpn['link'] = 'idle', current = false) => ({ id, name: id.toUpperCase(), server: `${id}.example.com`, enabled: link !== 'off', current, link, result: null, quota: null }) as Vpn;
const client = (id: string, via: string, state: Client['path']['state'], on = '') => ({ id, name: id, via, path: { state, vpn: on }, until: 0, access: { open: state !== 'off', why: state === 'off' ? 'off' : '', next: 0 } }) as unknown as Client;
const group = (id: string, vpns: string[], state: VpnGroup['state'], on = '') => ({ id, name: id.toUpperCase(), vpns, state, vpn: on }) as VpnGroup;
const status = (more: object) => ({ enabled: true, state: 'connected', ranking: [], settings: { order: 'mine', use: '' }, clients: [], profiles: [], groups: [], ...more }) as unknown as Status;
const looks = (m: ReturnType<typeof mapOf>) => Object.fromEntries([...m.nodes.map((n) => [n.key, n.look]), ...m.wires.map((w) => [`${w.from} ${w.to}`, w.look])]);

// Two groups that share a VPN, a client with a VPN of its own, and one whose only VPN is switched off.
const s = status({
  profiles: [vpn('a', 'connected', true), vpn('b', 'connected'), vpn('c', 'failed'), vpn('d', 'standby'), vpn('off', 'off'), vpn('gone', 'off')],
  groups: [group('g', ['a', 'b'], 'connected', 'b'), group('h', ['c'], 'blocked'), group('free', ['a', 'd'], 'idle')],
  clients: [client('pc', '', 'connected', 'a'), client('tv', 'g:g', 'connected', 'b'), client('cam', 'g:h', 'blocked'), client('nas', 'v:b', 'connected', 'b'), client('bad', 'v:off', 'blocked'), client('old', '', 'off')],
});
it('shows each client, group and VPN with the state of its path', () => {
  expect(looks(mapOf(s))).toEqual({
    'client:pc': 'use', 'client:tv': 'use', 'client:cam': 'bad', 'client:nas': 'use', 'client:bad': 'bad', 'client:old': 'idle', 'group:': 'use', 'group:g': 'use', 'group:h': 'bad', 'group:free': 'idle',
    'vpn:a': 'use', 'vpn:b': 'use', 'vpn:c': 'bad', 'vpn:d': 'ready', 'vpn:off': 'bad',
    'client:pc group:': 'use', 'client:tv group:g': 'use', 'client:cam group:h': 'bad', 'client:nas vpn:b': 'use', 'client:bad vpn:off': 'bad', 'client:old group:': 'idle',
    'group: vpn:a': 'use', 'group: vpn:b': 'ready', 'group: vpn:c': 'bad', 'group: vpn:d': 'ready', 'group:g vpn:a': 'ready', 'group:g vpn:b': 'use', 'group:h vpn:c': 'bad', 'group:free vpn:a': 'ready', 'group:free vpn:d': 'ready',
  });
});
it('sends the default through the group it uses, also when that group has nobody of its own', () => {
  const m = looks(mapOf({ ...s, settings: { ...s.settings, use: 'free' } }));
  expect(m).toMatchObject({ 'client:pc group:free': 'use', 'group:free': 'use', 'group:free vpn:a': 'use', 'group:free vpn:d': 'ready' }); expect(m).not.toHaveProperty('group:');
  // The group's own clients can be on another VPN than the default.
  expect(looks(mapOf({ ...s, settings: { ...s.settings, use: 'g' } }))).toMatchObject({ 'group:g vpn:a': 'use', 'group:g vpn:b': 'use' });
});
it('shows nothing as working while all VPNs are off', () => {
  const m = looks(mapOf({ ...s, enabled: false, state: 'stopped' }));
  expect(Object.values(m)).not.toContain('use'); expect(m['client:pc']).toBe('bad'); expect(m['client:tv group:g']).toBe('bad');
});
it('shows every VPN that a group uses at once', () => {
  const pool = [{ id: 'a', share: 60, rate: 3e6 }, { id: 'b', share: 40, rate: 2e6 }], tv = { ...client('tv', 'g:g', 'connected', 'a') }; tv.path.more = ['b'];
  const m = mapOf({ ...s, clients: [tv], groups: [{ ...group('g', ['a', 'b', 'd'], 'connected', 'a'), order: 'pool', pool }] });
  expect(looks(m)).toMatchObject({ 'group:g vpn:a': 'use', 'group:g vpn:b': 'use', 'group:g vpn:d': 'ready' });
  expect(m.nodes.find((n) => n.key === 'group:g')!.about).toBe('3 VPNs. Shares connections among A 60%, B 40%. Together 5 Mbps now'); expect(m.nodes.find((n) => n.key === 'client:tv')!.about).toBe('Shares its connections among A, B, from "G".');
});
it('follows a path both ways, and no further', () => expect([...trace(mapOf(s), 'group:g').on].sort()).toEqual(['client:tv', 'group:g', 'vpn:a', 'vpn:b']));
it('keeps blocked clients when only what is in use is shown', () => {
  expect(inUse(mapOf(s)).nodes.map((n) => n.key)).toEqual(['client:pc', 'client:tv', 'client:cam', 'client:nas', 'client:bad', 'group:', 'group:g', 'group:h', 'vpn:a', 'vpn:b', 'vpn:off']);
});
it('gives every box a place of its own, and every wire two ends', () => {
  const long = mapOf(status({ profiles: Array.from({ length: 150 }, (_, i) => vpn(`v${i}`, i === 120 ? 'connected' : 'idle', i === 120)), clients: [client('tv', '', 'connected', 'v120')] })), d = layout(long);
  expect(new Set(Object.values(d.at).map((p) => `${p.column} ${p.y}`)).size).toBe(152); expect(d.at['vpn:v120'].y).toBe(0);
  expect(d.paths.length).toBe(151); expect(d.paths.some((p) => p.d.includes('NaN'))).toBe(false); expect(layout(mapOf(s)).paths.length).toBe(mapOf(s).wires.length);
});
