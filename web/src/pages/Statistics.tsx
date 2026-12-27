import { Alert, Badge, Button, Card, Group, Loader, SegmentedControl, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState, type ReactNode } from 'react';
import { api, useStatus, type ClientUse, type Host, type Hosts, type Overview, type Session, type Status, type VpnUse } from '../app/api';
import { ago, dateTime, dayName, duration, mbps, plural, size, time } from '../app/format';
import { Columns, type Series } from '../kit/Chart';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { Line, Two } from '../kit/parts';

// ---- the period, the same on every tab
const PERIODS = [{ value: '1', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '365', label: 'Year' }];
const usePeriod = () => useLocalStorage({ key: 'cmdvpn-period', defaultValue: '7', getInitialValueInEffect: false });
function Period() { const [days, set] = usePeriod(); return <SegmentedControl size="xs" aria-label="Period" data={PERIODS} value={days} onChange={set} style={{ alignSelf: 'flex-start' }} />; }
function useStats<T>(name: string, more: object = {}) {
  const [days] = usePeriod();
  return useQuery({ queryKey: [name, days, more], queryFn: () => api<T>(name, { days: Number(days), ...more }), refetchInterval: 60_000, placeholderData: keepPreviousData });
}
const Wait = ({ error }: { error: Error | null }) => (error ? <Alert color="red">{error.message}</Alert> : <Group gap="xs"><Loader size="sm" /><Text size="sm">Adding up…</Text></Group>);

// ---- names and colors. A color belongs to a VPN's place in the list, so it is the same in every chart
const COLORS = [1, 2, 3, 4, 5].map((n) => `var(--chart-${n})`), REST = 'var(--chart-rest)';
function useNames() {
  const s = useStatus();
  return useMemo(() => ({
    vpn: (id: string, name = '') => s.profiles.find((p) => p.id === id)?.name ?? (name ? `${name} (deleted)` : 'Deleted VPN'),
    client: (id: string) => s.clients.find((c) => c.id === id)?.name ?? 'Deleted client',
  }), [s.profiles, s.clients]);
}
function vpnSeries(s: Status): Series[] { return [...s.profiles.slice(0, COLORS.length).map((p, i) => ({ key: p.id, name: p.name, color: COLORS[i] })), { key: 'rest', name: 'Other VPNs', color: REST }]; }
const share = (use: Record<string, number>, name: (id: string) => string) => {
  const l = Object.entries(use).sort((a, b) => b[1] - a[1]), all = l.reduce((n, x) => n + x[1], 0);
  return all ? l.slice(0, 3).map(([id, n]) => `${name(id)} ${Math.round(n / all * 100)}%`).join(', ') + (l.length > 3 ? ` and ${l.length - 3} more` : '') : '';
};
const hours = (list: number[]) => list.map((n, h) => ({ label: `${h}`, title: `${String(h).padStart(2, '0')}:00 to ${String((h + 1) % 24).padStart(2, '0')}:00`, parts: { n } }));

const Figure = ({ label, value, sub }: { label: string; value: ReactNode; sub: string }) => <Card withBorder><Text size="sm" c="dimmed">{label}</Text><Text fz={26} fw={600} ff="heading" lh={1.3}>{value}</Text><Text size="xs" c="dimmed">{sub}</Text></Card>;
const Section = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => <Card withBorder><Title order={5}>{title}</Title>{text && <Text size="sm" c="dimmed">{text}</Text>}<div style={{ marginTop: 'var(--mantine-spacing-sm)' }}>{children}</div></Card>;

const WHY: Record<string, string> = { start: 'Best that worked', retry: 'Worked again', manual: 'Picked by you', failover: 'The one before it failed', limit: 'The one before it reached its data limit', failback: 'Switched back up the list', faster: 'Clearly faster', changed: 'Its settings changed', test: 'Leak test' };
const END: Record<string, string> = { '': 'Still in use', switched: 'Switched', dropped: 'Dropped', off: 'Switched off', failed: 'Failed', test: 'Leak test', restart: 'Gateway restarted' };
function Sessions({ list, one }: { list: Session[]; one?: boolean }) {
  const names = useNames();
  return (
    <DataTable rows={list} id={(r) => `${r.from}-${r.vpn}`} pageSize={10} sort={{ columnAccessor: 'from', direction: 'desc' }} empty="No connection in this period yet."
      columns={[
        ...(one ? [] : [{ key: 'vpn', title: 'VPN', card: 'title' as const, filter: 'select' as const, value: (r: Session) => names.vpn(r.vpn, r.name) }]),
        { key: 'from', title: 'From', card: one ? 'title' : 'line', value: (r) => r.from, render: (r) => dateTime(r.from) },
        { key: 'for', title: 'In use for', card: 'line', value: (r) => r.to - r.from, render: (r) => duration(r.to - r.from) },
        { key: 'ip', title: 'Public IP', card: 'line', value: (r) => r.ip, render: (r) => <Two sub={r.country}>{r.ip || 'Not known'}</Two> },
        { key: 'why', title: 'Why this one', card: 'line', value: (r) => WHY[r.why] ?? r.why },
        { key: 'end', title: 'Ended', card: 'line', value: (r) => END[r.end] ?? r.end },
      ]} />
  );
}

export function StatsOverview() {
  const s = useStatus(), { data: d, error } = useStats<Overview>('stats');
  if (!d) return <Stack><Period /><Wait error={error} /></Stack>;
  const sum = (f: (x: Overview['days'][number]) => number) => d.days.reduce((n, x) => n + f(x), 0), on = sum((x) => x.on), down = sum((x) => x.down), drops = d.vpns.reduce((n, v) => n + v.drops, 0);
  const rx = d.vpns.reduce((n, v) => n + v.rx, 0), tx = d.vpns.reduce((n, v) => n + v.tx, 0), series = vpnSeries(s), known = new Set(series.map((x) => x.key));
  const bars = d.days.map((x) => { const parts: Record<string, number> = {}; for (const [id, n] of Object.entries(x.vpn)) { const k = known.has(id) ? id : 'rest'; parts[k] = (parts[k] ?? 0) + n; } return { label: dayName(x.day), title: dayName(x.day, true), parts }; });
  return (
    <Stack>
      <Period />
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <Figure label="Through the VPNs" value={size(rx + tx)} sub={`${size(rx)} down, ${size(tx)} up, speed tests included`} />
        <Figure label="VPN up" value={on + down ? `${(on / (on + down) * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })}%` : 'No data'} sub={down ? `Down for ${duration(down)}. Clients were blocked` : 'Of the time it was switched on'} />
        <Figure label="Dropped connections" value={drops} sub={plural(d.vpns.reduce((n, v) => n + v.connects, 0), 'connection made', 'connections made')} />
        <Figure label="Leak watch" value={!d.watch ? 'No data' : d.bad ? plural(d.bad, 'problem') : 'No leaks'} sub={d.watch ? `Looked ${plural(d.watch, 'time')}` : 'It has not looked yet'} />
      </SimpleGrid>
      <Section title="Data each day"><Columns label="Data each day, by VPN" bars={bars} series={series} format={size} /></Section>
      <Section title="Busy hours" text={`What clients used in each hour of the day. The quietest hour is ${d.quietHour}.`}><Columns label="Data in each hour of the day" bars={hours(d.hours)} series={[{ key: 'n', name: 'Data', color: COLORS[0] }]} format={size} /></Section>
      <Title order={5}>VPNs in use, newest first</Title>
      <Sessions list={d.sessions} />
    </Stack>
  );
}

export function StatsVpns() {
  const s = useStatus(), editor = useEditor(), names = useNames(), { data: d, error } = useStats<Overview>('stats'), all = d?.vpns.reduce((n, v) => n + v.ms, 0) || 1;
  const speed = (id: string) => s.profiles.find((p) => p.id === id)?.speed;
  return (
    <Stack>
      <Period />
      {!d ? <Wait error={error} /> : (
        <DataTable rows={d.vpns} id={(v) => v.id} name={(v) => names.vpn(v.id, v.name)} openLabel="Open" onOpen={(v) => editor.open('vpnstats', v.id)} sort={{ columnAccessor: 'ms', direction: 'desc' }} empty="No VPN was used in this period."
          columns={[
            { key: 'name', title: 'VPN', card: 'title', value: (v) => names.vpn(v.id, v.name) },
            { key: 'ms', title: 'Time in use', card: 'line', value: (v) => v.ms, render: (v) => <Two sub={`${Math.round(v.ms / all * 100)}% of the time`}>{duration(v.ms)}</Two> },
            { key: 'data', title: 'Data', card: 'line', value: (v) => v.rx + v.tx, render: (v) => <Two sub={`${size(v.tx)} up`}>{size(v.rx)} down</Two> },
            { key: 'peak', title: 'Busiest', card: 'line', value: (v) => v.peak, render: (v) => (v.peak ? mbps(v.peak) : 'None') },
            { key: 'speed', title: 'Speed test', card: 'line', value: (v) => speed(v.id)?.mbps ?? -1, render: (v) => { const x = speed(v.id); return x?.mbps ? `${x.mbps} Mbps` : x?.error ? 'Failed' : 'None yet'; } },
            { key: 'drops', title: 'Dropped', card: 'line', value: (v) => v.drops, render: (v) => <Two sub={`${plural(v.connects, 'connection')}${v.fails ? `, ${v.fails} failed` : ''}`}>{v.drops ? plural(v.drops, 'time') : 'Never'}</Two> },
          ]} />
      )}
    </Stack>
  );
}

export function StatsClients() {
  const s = useStatus(), editor = useEditor(), names = useNames(), { data: d, error } = useStats<Overview>('stats');
  return (
    <Stack>
      <Period />
      {!d ? <Wait error={error} /> : (
        <DataTable rows={d.clients} id={(c) => c.id} name={(c) => names.client(c.id)} openLabel="Open" onOpen={(c) => editor.open('clientstats', c.id)} sort={{ columnAccessor: 'data', direction: 'desc' }} empty="No client moved any data in this period."
          columns={[
            { key: 'name', title: 'Client', card: 'title', filter: 'text', value: (c) => names.client(c.id) },
            { key: 'data', title: 'Data', card: 'line', value: (c) => c.up + c.down, render: (c) => <Two sub={`${size(c.up)} up`}>{size(c.down)} down</Two> },
            { key: 'vpn', title: 'VPNs used', card: 'line', value: (c) => share(c.vpn, names.vpn), render: (c) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{share(c.vpn, names.vpn) || 'Not known'}</Text> },
            { key: 'ms', title: 'Active for', card: 'line', value: (c) => c.ms, render: (c) => duration(c.ms) },
            { key: 'hosts', title: 'Hostnames', card: 'line', value: (c) => c.hosts, render: (c) => (s.settings.stats.names || c.hosts ? c.hosts.toLocaleString() : 'Off') },
          ]} />
      )}
    </Stack>
  );
}

/** "a.b.example.co.uk" to "example.co.uk". Not perfect for every country, but close. */
const site = (name: string) => { const p = name.split('.'); return p.slice(p.length > 2 && p.at(-1)!.length === 2 && p.at(-2)!.length <= 3 ? -3 : -2).join('.'); };
function bySite(list: Host[]) {
  const out = new Map<string, Host>();
  for (const h of list) { const k = site(h.name), o = out.get(k) ?? { name: k, n: 0, last: 0, by: {} }; out.set(k, o); o.n += h.n; o.last = Math.max(o.last, h.last); for (const [c, n] of Object.entries(h.by)) o.by[c] = (o.by[c] ?? 0) + n; }
  return [...out.values()];
}
function HostTable({ d, one }: { d: Hosts; one?: boolean }) {
  const names = useNames(), [group, setGroup] = useState(true), rows = useMemo(() => (group ? bySite(d.list) : d.list), [d, group]);
  return (
    <Stack gap="xs">
      <Group justify="space-between"><Text size="sm" c="dimmed">{d.total.toLocaleString()} different hostnames, looked up {plural(d.lookups, 'time')}.{d.total > d.list.length && ` The ${d.list.length.toLocaleString()} most used are listed.`}</Text><Switch label="Group by website" checked={group} onChange={(e) => setGroup(e.currentTarget.checked)} /></Group>
      <DataTable rows={rows} id={(h) => h.name} pageSize={one ? 10 : 25} sort={{ columnAccessor: 'n', direction: 'desc' }} empty="No hostnames in this period yet."
        columns={[
          { key: 'name', title: group ? 'Website' : 'Hostname', card: 'title', filter: 'text', value: (h) => h.name, render: (h) => <span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{h.name}</span> },
          { key: 'n', title: 'Lookups', card: 'line', value: (h) => h.n, render: (h) => h.n.toLocaleString() },
          ...(one ? [] : [{ key: 'by', title: 'Clients', card: 'line' as const, filter: 'text' as const, value: (h: Host) => Object.keys(h.by).map(names.client).join(', '), render: (h: Host) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{Object.entries(h.by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c]) => names.client(c)).join(', ')}{Object.keys(h.by).length > 4 && ` and ${Object.keys(h.by).length - 4} more`}</Text> }]),
          { key: 'last', title: 'Last', card: 'line', value: (h) => h.last, render: (h) => ago(h.last) },
        ]} />
    </Stack>
  );
}
function NamesOff() {
  const nav = useNavigate();
  return <Alert color="gray" title="Counting hostnames is off"><Group justify="space-between"><Text size="sm">Nothing new is added.</Text><Button size="compact-sm" variant="default" onClick={() => void nav({ to: '/$page/$tab', params: { page: 'settings', tab: 'statistics' } })}>Open settings</Button></Group></Alert>;
}
export function StatsNames() {
  const s = useStatus(), [days] = usePeriod(), { data: d, error } = useStats<Hosts>('names');
  return (
    <Stack>
      <Period />
      {!s.settings.stats.names && <NamesOff />}
      {Number(days) > s.settings.stats.keepNames && <Text size="sm" c="dimmed">Hostnames are kept for {plural(s.settings.stats.keepNames, 'day')}, so only those are counted.</Text>}
      {d ? <HostTable d={d} /> : <Wait error={error} />}
    </Stack>
  );
}

function VpnWindow({ id }: EditorProps) {
  const s = useStatus(), names = useNames(), { data: d, error } = useStats<VpnUse>('vpnStats', { id }), v = s.profiles.find((p) => p.id === id);
  const title = v?.name ?? (d?.sessions[0] ? names.vpn(id!, d.sessions[0].name) : 'Deleted VPN');
  if (!d) return <EditorWindow title={title}><Wait error={error} /></EditorWindow>;
  const good = d.speeds.filter((x) => x.mbps).map((x) => x.mbps!), t = d.total;
  return (
    <EditorWindow title={title}>
      <Stack>
        <Period />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing={6}>
          <Stack gap={6}><Line label="Total time in use">{duration(t.ms ?? 0)}</Line><Line label="Total downloaded">{size(t.rx ?? 0)}</Line><Line label="Total uploaded">{size(t.tx ?? 0)}</Line></Stack>
          <Stack gap={6}><Line label="Connected">{plural(t.connects ?? 0, 'time')}</Line><Line label="Dropped">{plural(t.drops ?? 0, 'time')}</Line><Line label="Could not connect">{plural(t.fails ?? 0, 'time')}</Line></Stack>
        </SimpleGrid>
        <Title order={5}>Data each day</Title>
        <Columns label="Data each day" bars={d.days.map((x) => ({ label: dayName(x.day), title: `${dayName(x.day, true)}, in use for ${duration(x.ms)}`, parts: { rx: x.rx, tx: x.tx } }))} series={[{ key: 'rx', name: 'Downloaded', color: COLORS[0] }, { key: 'tx', name: 'Uploaded', color: COLORS[1] }]} format={size} />
        <Title order={5}>Public IP addresses it has had</Title>
        <DataTable rows={d.ips} id={(x) => x.ip} pageSize={10} sort={{ columnAccessor: 'last', direction: 'desc' }} empty="None yet."
          columns={[
            { key: 'ip', title: 'Address', card: 'title', value: (x) => x.ip, render: (x) => <Two sub={x.country}>{x.ip}</Two> },
            { key: 'first', title: 'First seen', card: 'line', value: (x) => x.first, render: (x) => dateTime(x.first) }, { key: 'last', title: 'Last seen', card: 'line', value: (x) => x.last, render: (x) => ago(x.last) },
            { key: 'times', title: 'Connections', card: 'line', value: (x) => x.times, render: (x) => x.times || 'Only tested' },
          ]} />
        <Title order={5}>Speed tests</Title>
        {good.length > 0 && <Text size="sm" c="dimmed">On average {Math.round(good.reduce((a, b) => a + b, 0) / good.length)} Mbps. Best {Math.max(...good)}, worst {Math.min(...good)}.</Text>}
        <Columns label="Speed tests" bars={d.speeds.slice(0, 40).reverse().map((x) => ({ label: dayName(x.t), title: `${dateTime(x.t)}${x.error ? `: ${x.error}` : x.ms ? `, ${x.ms} ms delay` : ''}`, parts: { n: x.mbps ?? 0 } }))} series={[{ key: 'n', name: 'Speed', color: COLORS[0] }]} format={(n) => `${Math.round(n)} Mbps`} />
        <Title order={5}>When it was in use</Title>
        <Sessions list={d.sessions} one />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('vpnstats', VpnWindow);

function ClientWindow({ id }: EditorProps) {
  const s = useStatus(), names = useNames(), { data: d, error } = useStats<ClientUse>('clientStats', { id }), c = s.clients.find((x) => x.id === id), title = c?.name ?? 'Deleted client';
  if (!d) return <EditorWindow title={title}><Wait error={error} /></EditorWindow>;
  return (
    <EditorWindow title={title}>
      <Stack>
        <Period />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing={6}>
          <Stack gap={6}><Line label="Total downloaded">{size(c?.down ?? 0)}</Line><Line label="Total uploaded">{size(c?.up ?? 0)}</Line></Stack>
          <Stack gap={6}><Line label="Last active">{ago(c?.last ?? 0)}</Line><Line label="Last used VPN">{c?.vpn ? names.vpn(c.vpn) : 'None today'}</Line></Stack>
        </SimpleGrid>
        <Title order={5}>Data each day</Title>
        <Columns label="Data each day" bars={d.days.map((x) => ({ label: dayName(x.day), title: dayName(x.day, true), parts: { down: x.down, up: x.up } }))} series={[{ key: 'down', name: 'Downloaded', color: COLORS[0] }, { key: 'up', name: 'Uploaded', color: COLORS[1] }]} format={size} />
        <Title order={5}>Which VPN it used</Title>
        <DataTable rows={d.spells} id={(x) => `${x.from}-${x.vpn}`} pageSize={10} sort={{ columnAccessor: 'from', direction: 'desc' }} empty="It moved no data in this period."
          columns={[
            { key: 'vpn', title: 'VPN', card: 'title', filter: 'select', value: (x) => names.vpn(x.vpn, x.name) },
            { key: 'from', title: 'From', card: 'line', value: (x) => x.from, render: (x) => dateTime(x.from) }, { key: 'to', title: 'To', card: 'line', value: (x) => x.to, render: (x) => time(x.to) },
            { key: 'data', title: 'Data', card: 'line', value: (x) => x.up + x.down, render: (x) => <Two sub={`${size(x.up)} up`}>{size(x.down)} down</Two> },
          ]} />
        <Title order={5}>Busy hours</Title>
        <Columns label="Data in each hour of the day" bars={hours(d.hours)} series={[{ key: 'n', name: 'Data', color: COLORS[0] }]} format={size} />
        <Title order={5}>Hostnames</Title>
        {(!s.settings.stats.names || c?.names === false) && <Badge variant="light" color="gray" tt="none">Counting is off</Badge>}
        <HostTable d={d.hosts} one />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('clientstats', ClientWindow);
