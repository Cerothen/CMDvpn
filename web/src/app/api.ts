import { useSyncExternalStore } from 'react';
import { t } from '../i18n';
import { say } from './gateway';

export type State = 'stopped' | 'connecting' | 'connected' | 'down';
export interface Speed { id: string; name: string; t: number; mbps?: number; ms?: number; error?: string; /** Whether the gateway's log was kept with it. */ log?: boolean; auto?: boolean; usual?: number; /** The provider it was measured with. Older tests have none. */ source?: string; via?: string }
/** What answered: the VPN server itself, or the nearest big DNS server behind it. */
type PingTo = 'server' | 'internet' | '';
/** Five pings through a VPN. ms is null if none was answered, jitter how much they differ and loss a percentage. */
export interface Ping { t: number; ms: number | null; jitter: number | null; loss: number; to: PingTo; ip: string; error?: string }
export interface Lookup { vpn: string; server: string; name: string; type: string; status: string; ms: number; cut: boolean; answers: { name: string; type: string; ttl: number; value: string }[] }
/** One ping test of an address. `name` is what was typed in, or blank for the VPN server. */
export interface Pinged { vpn: string; name: string; ip: string; ms: number | null; jitter: number | null; loss: number; to: 'server' | 'internet' | '' }
/** Where speed tests download from. */
export interface Source { id: string; name: string; kind: 'download' | 'iperf3' | 'fast' | 'ookla'; url?: string; /** MB for each VPN. */ size?: number; host?: string; port?: number; portTo?: number; /** Seconds for each VPN. */ secs?: number; builtIn: boolean }
/** So much data, up and down together, over n units. `start` is a day on which a period starts, such as "2026-12-01". */
export interface Limit { bytes: number; n: number; unit: 'hour' | 'day' | 'week' | 'month'; start: string }
/** The current period of a limit. */
export interface Quota { used: number; from: number; to: number; full: boolean }
/** What makes a VPN the best one. */
export type By = 'speed' | 'ping' | 'both';
/** VPNs that clients can be bound to. The ids are in order. idle: no client uses it. vpn: the one in use. standby: the one that is kept connected. */
export interface VpnGroup { id: string; name: string; vpns: string[]; order: 'mine' | 'best' | 'pool'; by: By; spare: boolean; /** For a pool: how many VPNs it uses at once. */ many?: number; /** For a pool: a client reaches the same website through the same VPN. */ sites?: boolean; /** The VPNs that a pool uses now. share: of new connections, in percent. rate: what it carries, in bits a second. */ pool: { id: string; share: number; rate: number }[]; state: 'idle' | 'connecting' | 'connected' | 'blocked'; vpn: string; standby: string; since: number; error: string }
export interface Vpn {
  limit: Limit | null; quota: Quota | null;
  id: string; name: string; type: 'wireguard' | 'openvpn'; server: string; port: number; proto: string; needsAuth: boolean; user: string; /** The saved login it uses. Blank: its own. */ login: string; /** The speed test providers to try for it, in order. Empty: the main one. */ providers: string[];
  enabled: boolean; current: boolean; /** What it is doing, for whichever clients. standby: only kept ready. */ link: 'connected' | 'connecting' | 'standby' | 'testing' | 'failed' | 'full' | 'idle' | 'off'; exit: string; result: { ok: boolean; t: number; error?: string } | null; speed: Speed | null; ping: { /** What VPNs are compared by. */ now: { ms: number; loss: number; t: number; to: PingTo } | null; last: Ping | null }; rx: number; tx: number; ms: number; connects: number; drops: number; fails: number;
}
export interface SavedLogin { id: string; name: string; user: string }
/** One field of the form for a service. A secret is never sent back to the page. */
export interface AlertField { key: string; label: string; type: 'text' | 'secret' | 'choice' | 'number' | 'yes'; optional?: boolean; about?: string; need?: string; placeholder?: string; start?: string | number; options?: [string, string][]; link?: string }
export interface AlertForm { id: string; name: string; fields: AlertField[] }
/** Somewhere alerts are sent. kept: the secrets it has. home: the local address it is reached at, or blank for the internet. waiting: messages not sent yet. */
/** One entry of the activity list. */
export interface Happened { t: number; kind?: string; level?: 'warn' | 'error'; m: string }
/** A VPN that could have been chosen. */
export interface Candidate { name: string; mbps?: number; ping?: number; drops?: number; note?: 'off' | 'full' | 'failed' }
export interface Activities { list: (Happened & { why?: string[]; list?: Candidate[] })[]; more: boolean }
/** s: the service. l: the level. */
export interface LogLine { t: number; s: string; l: 'debug' | 'info' | 'warn' | 'error'; m: string }
export interface Lines { list: LogLine[]; more: boolean; version: string }
export interface Alert { id: string; name: string; kind: string; enabled: boolean; events: string[]; fields: Record<string, string | number | boolean>; kept: string[]; place: string; home: string; waiting: number; last: { t: number; error: string } | null }
/** Days are 0 (Sunday) to 6. If `to` isn't later than `from`, it is on the next day. */
export interface Hours { days: number[]; from: string; to: string }
/** How a client may connect. */
export type Way = 'gateway' | 'socks' | 'http' | 'wireguard';
export interface Client { /** Its WireGuard tunnel into the gateway. last: 0 for never. */ wg: { ip: string; made: number; last: number } | null; ways: Way[]; /** The VPNs it may use: blank for the default, "g:" and a group, or "v:" and a VPN. */ via: string; /** Where its traffic goes now. off: it has no access. */ path: { state: 'connected' | 'connecting' | 'blocked' | 'off'; vpn: string; /** The others, for a group that uses several at once. */ more?: string[] }; /** When access ends for good, or 0. */ until: number; /** When it has access. Empty: always. */ hours: Hours[]; access: { open: boolean; why: '' | 'off' | 'ended' | 'hours' | 'data'; /** When that changes by itself, or 0. */ next: number }; limit: Limit | null; quota: Quota | null; id: string; name: string; ip: string; mac: string; user: string; enabled: boolean; last: number; up: number; down: number; open: number; at: string[]; /** Whether its hostnames are counted. */ names: boolean; /** Its own DNS server: blank for the one of everyone, "vpn" for the VPN's own. */ dns: string; /** Whether blocklists count for it. */ block: boolean; /** An isolated client's network port, or blank for the home network. */ port: string; /** Its VLAN, or 0 for none. */ vlan: number; /** Why its own network doesn't work. */ fault: string; /** The VPN it last used today. */ vpn: string }
export interface Unknown { ip: string; mac: string; last: number; clash: string; /** Someone uses this page from it. */ self: boolean }
export interface Check { name: string; ok: boolean; leak?: boolean; skipped?: boolean; detail: string }
export interface TestResult { title: string; ok: boolean; checks: Check[] }
export interface Forward { proto: 'tcp' | 'udp'; port: number; toPort: number; client: string; name: string; /** home: from the home network to an isolated client. Missing: from the VPN. */ side?: 'home'; /** From the home network, only these addresses. */ only?: string[] }
/** Blocklists of the DNS service. count: since it started. own, allow: entries, one on each line. */
export interface Blocking { on: boolean; entries: number; count: number; lists: { id: string; name: string; url: string; on: boolean; n: number; t: number; error: string }[]; own: string; allow: string; recent: { t: number; name: string; /** Where it leads, if that is why. */ ip: string; list: string; own: boolean; client: string }[] }
export interface TriedDns { server: string; ok: boolean; ms: number; error: string }
export interface Settings { lanNets: string[]; /** Where isolated clients get their addresses from. */ isoNet: string; /** Blank: automatic. An IPv4 address, or encrypted servers with commas between. */ dns: string; bootstrapDns: string[]; homeIp: string; autoApprove: boolean; socks: { enabled: boolean; port: number }; /** For devices that connect to the gateway itself. host: blank for the known home address. */ wg: { enabled: boolean; port: number; away: boolean; host: string }; http: { enabled: boolean; port: number }; /** Automatic proxy setup. only: just the sites go through the VPN. except: everything else does. */ pac: { enabled: boolean; mode: 'only' | 'except'; sites: string[] }; /** best: by speed tests and drops. mine: the list. */ order: 'best' | 'mine'; by: By; /** The group that the default uses. Blank: every VPN. */ use: string; /** Most VPNs connected at once, 0 for any number. */ maxVpns: number; spare: boolean; speed: { mode: string; /** Blank: the quietest hour. */ at: string; every: number; slower: number; delay: number; /** The main provider, for VPNs without their own. */ source: string; /** Someone accepted Ookla's terms for its Speedtest tool. */ ookla: boolean }; leakEvery: number; leakWatch: number;
  failback: { mode: string; after: number; every: number; at: string; wait: number; to: string; manual: boolean }; stats: { names: boolean; keepNames: number; keep: number; keepActivity: number; keepLog: number }; /** every: minutes, for connected VPNs. others: hours, for the rest. 0 is off. */ ping: { every: number; others: number }; updates: { mode: 'off' | 'notify' | 'auto'; pre: boolean; every: number; at: string }; timezone: string }
export interface Status {
  state: State; since: number; error: string; current: string; publicIp: string; country: string; leaked: number; rx: number; tx: number; retryAt: number; enabled: boolean; busy: boolean;
  events: (Happened & { /** The first reason. */ why?: string })[]; tests: { running: boolean; step: string; list: TestResult[]; at: number }; histAt: number; totalsSince: number;
  lastLeak: { t: number; ok: boolean; leak: boolean; dismissed: boolean } | null; speed: { running: string; next: number; pending: { name: string; at: number } | null; sources: Source[] }; /** running: the VPN that is connected for a ping or a lookup. */ ping: { running: string };
  /** Null while it is switched off. */ spare: { id: string; name: string; state: 'ready' | 'connecting' | 'none'; error: string } | null; /** The VPNs of the default that can be used, best first. */ ranking: { id: string; /** As measured, with the provider `source`. */ mbps: number; source: string; /** What that is on the scale of the provider `scale`, if it can be compared. */ as: number; comparable: boolean; scale: string; /** Milliseconds, 0 if not known. */ ping: number; drops: number; failing: boolean }[];
  failback: { name: string; state: 'picked' | 'manual' | 'quiet' | 'daily' | 'steady' | 'waiting'; at: number } | null; watch: { t: number; ok: boolean; leak: boolean; dismissed: boolean; checks: Check[] }; quietHour: string;
  lan: { ip: string; router: string; own: string } | null; /** The gateway's network ports. main: the one to the home network. */ ports: { name: string; main: boolean }[]; clients: Client[]; unknown: Unknown[]; profiles: Vpn[]; groups: VpnGroup[]; logins: SavedLogin[]; alerts: Alert[];
  /** Devices connecting by WireGuard. address: what those outside the home connect to. */ wg: { error: string; address: string };
  dns: { listen: string; upstream: string; source: string; silent: string; seenAs: string; bootstrap: string[]; needed: boolean; /** The encrypted server of everyone, null without one. ok is null until it is known. */ secure: { servers: string[]; server: string; ok: boolean | null; error: string; ms: number } | null; /** What is wrong with encrypted servers that don't work, also those of single clients. */ failing: string[]; block: Blocking }; /** ip: what the home address or hostname stands for now. */ home: { ip: string; error: string; /** Home's public address, from the home router or else from the settings. Blank if neither knows. */ now: string }; /** Every VPN that traffic gets through now, the one in use first. spare: it is only kept ready. */ connected: { id: string; ip: string; spare: boolean }[]; forwards: Forward[]; settings: Settings;
}
export interface LeakRun { t: number; auto: boolean; vpn: string; ok: boolean; leak: boolean; /** Someone judged it a false alarm. */ dismissed?: boolean; /** The gateway's log was saved with it. */ log?: boolean; list: TestResult[] }
export interface WatchRun { t: number; leak: boolean; dismissed?: boolean; log?: boolean; vpn: string; checks: Check[] }
export interface History { leaks: LeakRun[]; speeds: Speed[]; watch: WatchRun[] }
export interface Session { vpn: string; name: string; ip: string; country: string; why: string; from: number; to: number; end: string }
export interface Host { name: string; n: number; last: number; by: Record<string, number> }
export interface Hosts { total: number; lookups: number; list: Host[] }
export interface Overview {
  days: { day: string; on: number; down: number; off: number; vpn: Record<string, number>; clients: Record<string, number> }[]; hours: number[]; watch: number; bad: number; quietHour: string; sessions: Session[];
  vpns: { id: string; name: string; rx: number; tx: number; ms: number; connects: number; drops: number; fails: number; peak: number }[];
  clients: { id: string; up: number; down: number; ms: number; vpn: Record<string, number>; hosts: number }[];
}
export interface VpnUse { days: { day: string; rx: number; tx: number; ms: number }[]; sessions: Session[]; ips: { ip: string; country: string; first: number; last: number; times: number }[]; total: Partial<Record<'rx' | 'tx' | 'ms' | 'connects' | 'drops' | 'fails', number>>; speeds: Speed[] }
export interface ClientUse { days: { day: string; up: number; down: number }[]; hours: number[]; spells: { vpn: string; name: string; from: number; to: number; up: number; down: number }[]; hosts: Hosts }
export interface SystemCheck { group: string; name: string; status: 'ok' | 'warn' | 'bad' | 'unknown'; detail: string; effect?: string; fix?: { where: string; commands: string[] } }
export interface Updates {
  /** Where updates come from. main: releases. */ branch: string;
  version: string; docker: boolean; pre: boolean; running: boolean; step: string; at: number; lines: string[]; installed: boolean; error: string;
  found: { version: string; newer: boolean; prerelease: boolean; notes: string } | null; /** The newest releases of any kind. */ recent: { version: string; prerelease: boolean; notes: string }[];
  /** When automatic updates happen, the version that waits for it, and one that isn't tried again by itself. */ clock: string; waiting: string; failed: string; /** The next check, 0 for never. */ next: number;
}
/** One automatic backup of the settings. what: the change that led to it. changes: what is different from now. */
export interface SavedSet { id: number; t: number; kind: 'first' | 'change' | 'before' | 'rollback' | 'import'; what: string[]; readable: boolean; vpns: number; clients: number; changes: string[] }
export interface Login { user: string; pass: string }
export interface Oidc { enabled?: boolean; issuer?: string; baseUrl?: string; clientId?: string; users?: string[]; groups?: string[]; ip?: string; ca?: string; hasSecret?: boolean; passwords: boolean; viaSso: boolean }

/** `field` names the form field the gateway did not accept. */
export class ApiError extends Error {
  constructor(message: string, readonly code: number, readonly field?: string) { super(message); }
}

// ---- who is signed in, and what the gateway last said
interface Live { phase: 'starting' | 'in' | 'out'; offline: boolean; status: Status | null }
let live: Live = { phase: 'starting', offline: false, status: null };
const watchers = new Set<() => void>();
const set = (x: Partial<Live>) => { live = { ...live, ...x }; watchers.forEach((f) => f()); };
export const useLive = () => useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => live);
/** Only for pages, which are shown once the first status is there. */
export const useStatus = () => useLive().status!;

export async function api<T = object>(name: string, body: object = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new ApiError(t('api.theGatewayCantBeReached'), 0); }
  const answer = await r.json().catch(() => ({ error: t('api.theGatewayGaveNoUsable') }));
  if (r.status === 401 && name !== 'login' && name !== 'methods') signedOut();
  if (!r.ok) throw new ApiError(say(answer.error), r.status, answer.field);
  return answer;
}

let source: EventSource | null = null, again = 0;
let replaced = false;
/** An update also replaces this page and ends the session. Then load the new page, not only the sign-in form of the old one. */
export const expectNewPage = () => { replaced = true; };
function signedOut() { if (replaced) return location.reload(); source?.close(); source = null; clearTimeout(again); set({ phase: 'out', status: null, offline: false }); }
/** Asks right away instead of waiting for the next live update. */
export async function refresh() {
  try { set({ status: await api<Status>('status'), phase: 'in', offline: false }); } catch (e) { if ((e as ApiError).code !== 401) set({ offline: true }); }
}
/** Listens for changes. The browser reconnects by itself, except after a refusal. */
export async function connect() {
  clearTimeout(again); source?.close(); source = null;
  await refresh();
  if (live.phase === 'out') return;
  if (live.offline) { again = window.setTimeout(() => void connect(), 3000); return; }
  const s = source = new EventSource('/api/events');
  s.addEventListener('status', (e) => set({ status: JSON.parse((e as MessageEvent).data), phase: 'in', offline: false }));
  s.addEventListener('offline', () => set({ offline: true }));
  s.addEventListener('signedout', signedOut);
  s.onerror = () => { if (source !== s) return; set({ offline: true }); if (s.readyState === EventSource.CLOSED) again = window.setTimeout(() => void connect(), 3000); };
}
export const signOut = () => api('logout').catch(() => {}).finally(signedOut);
