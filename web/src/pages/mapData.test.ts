import { expect, it } from 'vitest';
import type { Client, Status, Vpn } from '../app/api';
import { inUse, layout, mapOf, planOf, trace, type Plan } from './mapData';

const vpn = (id: string, more: Partial<Vpn> = {}) => ({ id, name: id.toUpperCase(), server: `${id}.example.com`, enabled: true, current: false, result: null, quota: null, ...more }) as Vpn;
const client = (id: string, why = '') => ({ id, name: id, until: 0, hours: [], access: { open: !why, why, next: 0 } }) as unknown as Client;
const status = (more: Partial<Status>) => ({ enabled: true, state: 'connected', spare: null, ranking: [], settings: { order: 'mine' }, clients: [], profiles: [], ...more }) as Status;
const looks = (m: ReturnType<typeof mapOf>) => Object.fromEntries([...m.nodes.map((n) => [n.key, n.look]), ...m.wires.map((w) => [`${w.from} ${w.to}`, w.look])]);

const s = status({ profiles: [vpn('a', { current: true }), vpn('b'), vpn('c', { result: { ok: false, t: 1, error: 'x' } }), vpn('off', { enabled: false })], clients: [client('tv'), client('old', 'off')], spare: { id: 'b', name: 'B', state: 'ready', error: '' } });
it('shows the path in use, the spare, a failed VPN and a client without access', () => {
  expect(looks(mapOf(s))).toEqual({ 'client:tv': 'use', 'client:old': 'idle', 'group:': 'use', 'vpn:a': 'use', 'vpn:b': 'ready', 'vpn:c': 'bad', 'client:tv group:': 'use', 'client:old group:': 'idle', 'group: vpn:a': 'use', 'group: vpn:b': 'ready', 'group: vpn:c': 'bad' });
});
it('never shows a path as working while VPNs are connecting, down or off', () => {
  for (const x of [{ state: 'connecting' }, { state: 'down', profiles: [vpn('a')] }, { enabled: false, state: 'stopped' }] as Partial<Status>[]) {
    const m = mapOf({ ...s, spare: null, ...x }); expect(Object.values(looks(m))).not.toContain('use');
    expect(m.nodes.find((n) => n.key === 'client:tv')!.look).toBe(x.state === 'connecting' ? 'wait' : 'bad');
  }
});

// Two groups that share a VPN, a client with a VPN of its own, and one whose only VPN is switched off.
const goes: Record<string, ReturnType<Plan['to']>> = { tv: { route: 'g' }, pc: { route: 'h' }, nas: { vpn: 'b' }, cam: { vpn: 'off' }, gone: { route: 'g' } };
const plan: Plan = { ...planOf(s), routes: [{ id: 'g', name: 'G', vpns: ['a', 'b'], now: 'a', state: 'connected' }, { id: 'h', name: 'H', vpns: ['c'], now: '', state: 'down' }], to: (c) => goes[c.id], up: { a: 'connected', b: 'connected' } };
const many = mapOf({ ...s, clients: ['tv', 'pc', 'nas', 'cam'].map((id) => client(id)) }, plan);
it('tells each group and single VPN apart', () => expect(looks(many)).toMatchObject({ 'client:tv': 'use', 'client:pc': 'bad', 'client:nas': 'use', 'client:cam': 'bad', 'vpn:off': 'bad', 'group:g vpn:b': 'ready', 'client:nas vpn:b': 'use', 'group:h vpn:c': 'bad' }));
it('follows a path both ways, and no further', () => expect([...trace(many, 'group:g').on].sort()).toEqual(['client:tv', 'group:g', 'vpn:a', 'vpn:b']));
it('keeps blocked clients when only what is in use is shown', () => {
  const m = inUse(mapOf({ ...s, clients: [client('tv'), client('pc'), client('gone', 'off')] }, plan));
  expect(m.nodes.map((n) => n.key)).toEqual(['client:tv', 'client:pc', 'group:g', 'group:h', 'vpn:a']);
});
it('gives every box a place of its own, and every wire two ends', () => {
  const long = mapOf(status({ profiles: Array.from({ length: 150 }, (_, i) => vpn(`v${i}`, { current: i === 120 })), clients: [client('tv')] })), d = layout(long);
  expect(new Set(Object.values(d.at).map((p) => `${p.column} ${p.y}`)).size).toBe(152); expect(d.at['vpn:v120'].y).toBe(0);
  expect(d.paths.length).toBe(151); expect(d.paths.some((p) => p.d.includes('NaN'))).toBe(false); expect(layout(many).paths.length).toBe(many.wires.length);
});
