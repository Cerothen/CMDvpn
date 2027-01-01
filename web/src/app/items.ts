/** Everything that has an editor, and what is linked to what. The gateway keeps the ids; the links are followed here. */
import type { Forward, Status } from './api';

export interface Item { id: string; name: string }
export type Kind = 'vpn' | 'login' | 'client' | 'port' | 'alert' | 'provider';
export type Port = Forward & Item;
/** A forwarded port is known by what makes it the only one, as in the gateway. The name in `client` is who gets it. */
export const portsOf = (s: Status): (Omit<Port, 'name'> & { name: string; to: string })[] => s.forwards.map((f) => ({ ...f, id: `${f.proto}-${f.port}`, name: `${f.proto.toUpperCase()} ${f.port}`, to: f.name }));
export const itemsOf = (s: Status, kind: Kind): Item[] => ({ vpn: s.profiles, login: s.logins, client: s.clients, port: portsOf(s), alert: s.alerts, provider: s.speed.sources.filter((x) => !x.builtIn) })[kind];
/** The items that link to one. */
export const usesOf = (s: Status, kind: 'login' | 'client' | 'provider', id: string) => (kind === 'provider' ? s.profiles.filter((p) => p.providers.includes(id)).map((p) => ({ kind: 'vpn', id: p.id, name: p.name })) : kind === 'login' ? s.profiles.filter((p) => p.login === id).map((p) => ({ kind: 'vpn', id: p.id, name: p.name })) : portsOf(s).filter((f) => f.client === id).map((f) => ({ kind: 'port', id: f.id, name: f.name })));
