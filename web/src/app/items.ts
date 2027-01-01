/** Everything that has an editor, and what is linked to what. The gateway keeps the ids; the links are followed here. */
import type { Forward, Status } from './api';

export interface Item { id: string; name: string }
export type Kind = 'vpn' | 'login' | 'client' | 'port' | 'alert' | 'provider' | 'group';
export type Port = Forward & Item;
/** A forwarded port is known by what makes it the only one, as in the gateway. The name in `client` is who gets it. */
export const portsOf = (s: Status): (Omit<Port, 'name'> & { name: string; to: string })[] => s.forwards.map((f) => ({ ...f, id: `${f.side === 'home' ? 'home-' : ''}${f.proto}-${f.port}`, name: `${f.proto.toUpperCase()} ${f.port}`, to: f.name }));
export const itemsOf = (s: Status, kind: Kind): Item[] => ({ vpn: s.profiles, login: s.logins, client: s.clients, port: portsOf(s), alert: s.alerts, group: s.groups, provider: s.speed.sources.filter((x) => !x.builtIn || x.kind === 'ookla') })[kind];
/** The items that link to one. */
export function usesOf(s: Status, kind: 'login' | 'client' | 'provider' | 'group', id: string) {
  const of = (k: Kind, l: Item[]) => l.map((x) => ({ kind: k, id: x.id, name: x.name }));
  if (kind === 'group') return of('client', s.clients.filter((c) => c.via === `g:${id}`));
  if (kind === 'client') return of('port', portsOf(s).filter((f) => f.client === id));
  return of('vpn', s.profiles.filter((p) => (kind === 'provider' ? p.providers.includes(id) : p.login === id)));
}
