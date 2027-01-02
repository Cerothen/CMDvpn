import { Alert, Badge, Button, Card, Group, Loader, SegmentedControl, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { IconChevronRight } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState, type ReactNode } from 'react';
import { api, useStatus, type ClientUse, type Host, type Hosts, type Overview, type Session, type Status, type VpnUse, type WatchRun } from '../app/api';
import { ago, dateTime, dayName, duration, mbps, number, size, time } from '../app/format';
import { Columns, type Series } from '../kit/Chart';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { Line, Two } from '../kit/parts';
import { t } from '../i18n';
import { say } from '../app/gateway';
import { judge } from './Checks';
import { Pools } from './Pools';

// ---- the period, the same on every tab
const PERIODS = () => [{ value: '1', label: t('statistics.today') }, { value: '7', label: t('statistics.n7Days') }, { value: '30', label: t('statistics.n30Days') }, { value: '90', label: t('statistics.n90Days') }, { value: '365', label: t('statistics.year') }];
export const usePeriod = () => useLocalStorage({ key: 'cmdvpn-period', defaultValue: '7', getInitialValueInEffect: false });
export function Period() { const [days, set] = usePeriod(); return <SegmentedControl size="xs" aria-label={t('statistics.period')} data={PERIODS()} value={days} onChange={set} style={{ alignSelf: 'flex-start' }} />; }
function useStats<T>(name: string, more: object = {}) {
  const [days] = usePeriod(), { histAt } = useStatus(); // histAt: a check was added or judged, which changes the counts
  return useQuery({ queryKey: [name, days, histAt, more], queryFn: () => api<T>(name, { days: Number(days), ...more }), refetchInterval: 60_000, placeholderData: keepPreviousData });
}
const Wait = ({ error }: { error: Error | null }) => (error ? <Alert color="red">{error.message}</Alert> : <Group gap="xs"><Loader size="sm" /><Text size="sm">{t('statistics.addingUp')}</Text></Group>);

// ---- names and colors. A color belongs to a VPN's place in the list, so it is the same in every chart
const COLORS = [1, 2, 3, 4, 5].map((n) => `var(--chart-${n})`), REST = 'var(--chart-rest)';
function useNames() {
  const s = useStatus();
  return useMemo(() => ({
    vpn: (id: string, name = '') => s.profiles.find((p) => p.id === id)?.name ?? (name ? t('statistics.deleted', { name }) : t('statistics.deletedVpn')),
    client: (id: string) => s.clients.find((c) => c.id === id)?.name ?? t('statistics.deletedClient'),
  }), [s.profiles, s.clients]);
}
function vpnSeries(s: Status): Series[] { return [...s.profiles.slice(0, COLORS.length).map((p, i) => ({ key: p.id, name: p.name, color: COLORS[i] })), { key: 'rest', name: t('statistics.otherVpns'), color: REST }]; }
const share = (use: Record<string, number>, name: (id: string) => string) => {
  const l = Object.entries(use).sort((a, b) => b[1] - a[1]), all = l.reduce((n, x) => n + x[1], 0);
  return all ? l.slice(0, 3).map(([id, n]) => `${name(id)} ${Math.round(n / all * 100)}%`).join(', ') + (l.length > 3 ? ` ${t('statistics.andMore', { n: l.length - 3 })}` : '') : '';
};
const hours = (list: number[]) => list.map((n, h) => ({ label: `${h}`, title: t('statistics.hourRange', { from: `${String(h).padStart(2, '0')}:00`, to: `${String((h + 1) % 24).padStart(2, '0')}:00` }), parts: { n } }));

const Figure = ({ label, value, sub, onOpen }: { label: string; value: ReactNode; sub: string; onOpen?: () => void }) => {
  const text = <><Group justify="space-between" wrap="nowrap"><Text size="sm" c="dimmed">{label}</Text>{onOpen && <IconChevronRight size={16} />}</Group><Text fz={26} fw={600} ff="heading" lh={1.3}>{value}</Text><Text size="xs" c="dimmed">{sub}</Text></>;
  return onOpen ? <Card withBorder component="button" ta="left" style={{ cursor: 'pointer', color: 'inherit' }} onClick={onOpen}>{text}</Card> : <Card withBorder>{text}</Card>;
};
export const Section = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => <Card withBorder><Title order={5}>{title}</Title>{text && <Text size="sm" c="dimmed">{text}</Text>}<div style={{ marginTop: 'var(--mantine-spacing-sm)' }}>{children}</div></Card>;

const WHY = (): Record<string, string> => ({ start: t('statistics.bestThatWorked'), retry: t('statistics.workedAgain'), manual: t('statistics.pickedByYou'), failover: t('statistics.theOneBeforeItFailed'), limit: t('statistics.theOneBeforeItReached'), failback: t('statistics.switchedBackUpTheList'), faster: t('statistics.clearlyFaster'), changed: t('statistics.itsSettingsChanged'), test: t('common.leakTest') });
const END = (): Record<string, string> => ({ '': t('statistics.stillInUse'), switched: t('statistics.switched'), dropped: t('statistics.dropped'), off: t('statistics.switchedOff'), failed: t('common.failed'), test: t('common.leakTest'), restart: t('statistics.gatewayRestarted') });
function Sessions({ list, one }: { list: Session[]; one?: boolean }) {
  const names = useNames();
  return (
    <DataTable rows={list} id={(r) => `${r.from}-${r.vpn}`} pageSize={10} sort={{ columnAccessor: 'from', direction: 'desc' }} empty={t('statistics.noConnectionInThisPeriod')}
      columns={[
        ...(one ? [] : [{ key: 'vpn', title: 'VPN', card: 'title' as const, filter: 'select' as const, value: (r: Session) => names.vpn(r.vpn, r.name) }]),
        { key: 'from', title: t('common.from'), card: one ? 'title' : 'line', value: (r) => r.from, render: (r) => dateTime(r.from) },
        { key: 'for', title: t('statistics.inUseFor'), card: 'line', value: (r) => r.to - r.from, render: (r) => duration(r.to - r.from) },
        { key: 'ip', title: t('common.publicIp'), card: 'line', value: (r) => r.ip, render: (r) => <Two sub={r.country}>{r.ip || t('statistics.notKnown')}</Two> },
        { key: 'why', title: t('statistics.whyThisOne'), card: 'line', value: (r) => WHY()[r.why] ?? r.why },
        { key: 'end', title: t('common.ended'), card: 'line', value: (r) => END()[r.end] ?? r.end },
      ]} />
  );
}

/** What the leak watch found in the period. */
function WatchFoundWindow() {
  const editor = useEditor(), { data: list, error } = useStats<WatchRun[]>('watchFound'), { data: d } = useStats<Overview>('stats');
  const word = (r: WatchRun) => (r.dismissed ? t('checks.falseAlarm') : r.leak ? t('common.leak') : t('common.problem'));
  return (
    <EditorWindow title={t('statistics.foundByTheLeakWatch')}>
      <Stack>
        <Period />
        {!list ? <Wait error={error} /> : <>
          {(d?.bad ?? 0) > list.filter((r) => !r.dismissed).length && <Text size="sm" c="dimmed">{t('statistics.onlyTheNewestAreListed')}</Text>}
          <DataTable rows={list} id={(r) => String(r.t)} name={(r) => dateTime(r.t)} pageSize={10} sort={{ columnAccessor: 't', direction: 'desc' }} empty={t('statistics.theLeakWatchFoundNothing')}
            actions={[
              { label: t('checks.viewLog'), hidden: (r) => !r.log, onClick: (r) => editor.open('testLog', `watch ${r.t}`) },
              { label: t('checks.markAsFalseAlarm'), hidden: (r) => !!r.dismissed, onClick: (r) => void judge('watch', r) },
              { label: t('checks.countItAgain'), hidden: (r) => !r.dismissed, onClick: (r) => void judge('watch', r) },
            ]}
            columns={[
              { key: 't', title: t('checks.when'), card: 'title', value: (r) => r.t, render: (r) => <Two sub={r.vpn}>{dateTime(r.t)}</Two> },
              { key: 'ok', title: t('checks.result'), card: 'badge', filter: 'select', value: word, render: (r) => <Badge variant="light" tt="none" color={r.dismissed ? 'gray' : r.leak ? 'red' : 'orange'}>{word(r)}</Badge> },
              { key: 'found', title: t('statistics.whatWasWrong'), card: 'line', value: (r) => r.checks.map((c) => say(c.detail || c.name)).join('. '), render: (r) => <Stack gap={4} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.checks.map((c) => <Two key={c.name} sub={c.detail && t('statistics.failedCheck', { name: say(c.name) })}>{say(c.detail || c.name)}</Two>)}</Stack> },
            ]} />
        </>}
      </Stack>
    </EditorWindow>
  );
}
registerEditor('watchfound', WatchFoundWindow);

export function StatsOverview() {
  const s = useStatus(), editor = useEditor(), { data: d, error } = useStats<Overview>('stats');
  if (!d) return <Stack><Period /><Wait error={error} /></Stack>;
  const sum = (f: (x: Overview['days'][number]) => number) => d.days.reduce((n, x) => n + f(x), 0), on = sum((x) => x.on), down = sum((x) => x.down), drops = d.vpns.reduce((n, v) => n + v.drops, 0);
  const rx = d.vpns.reduce((n, v) => n + v.rx, 0), tx = d.vpns.reduce((n, v) => n + v.tx, 0), series = vpnSeries(s), known = new Set(series.map((x) => x.key));
  const bars = d.days.map((x) => { const parts: Record<string, number> = {}; for (const [id, n] of Object.entries(x.vpn)) { const k = known.has(id) ? id : 'rest'; parts[k] = (parts[k] ?? 0) + n; } return { label: dayName(x.day), title: dayName(x.day, true), parts }; });
  return (
    <Stack>
      <Period />
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <Figure label={t('statistics.throughTheVpns')} value={size(rx + tx)} sub={t('statistics.downUpSpeedTestsIncluded', { rx: size(rx), tx: size(tx) })} />
        <Figure label={t('statistics.vpnUp')} value={on + down ? `${number(on / (on + down) * 100, 1)}%` : t('statistics.noData')} sub={down ? t('statistics.downForClientsWereBlocked', { down: duration(down) }) : t('statistics.ofTheTimeItWas')} />
        <Figure label={t('statistics.droppedConnections')} value={drops} sub={t('statistics.made', { count: d.vpns.reduce((n, v) => n + v.connects, 0) })} />
        <Figure label={t('common.leakWatch')} value={!d.watch ? t('statistics.noData') : d.bad ? t('n.problem', { count: d.bad }) : t('common.noLeaks')} sub={d.watch ? t('statistics.looked', { count: d.watch }) : t('statistics.itHasNotLookedYet')} onOpen={d.bad ? () => editor.open('watchfound', null) : undefined} />
      </SimpleGrid>
      <Section title={t('statistics.dataEachDay')}><Columns label={t('statistics.dataEachDayByVpn')} bars={bars} series={series} format={size} /></Section>
      <Section title={t('statistics.busyHours')} text={t('statistics.whatClientsUsedInEach', { quietHour: d.quietHour })}><Columns label={t('statistics.dataInEachHourOf')} bars={hours(d.hours)} series={[{ key: 'n', name: t('statistics.data'), color: COLORS[0] }]} format={size} /></Section>
      <Title order={5}>{t('statistics.vpnsInUseNewestFirst')}</Title>
      <Sessions list={d.sessions} />
    </Stack>
  );
}

export function StatsVpns() {
  const s = useStatus(), editor = useEditor(), names = useNames(), { data: d, error } = useStats<Overview>('stats'), all = d?.vpns.reduce((n, v) => n + v.ms, 0) || 1;
  const speed = (id: string) => s.profiles.find((p) => p.id === id)?.speed;
  return (
    <Stack>
      <Pools />
      <Period />
      {!d ? <Wait error={error} /> : (
        <DataTable rows={d.vpns} id={(v) => v.id} name={(v) => names.vpn(v.id, v.name)} openLabel={t('common.open')} onOpen={(v) => editor.open('vpnstats', v.id)} sort={{ columnAccessor: 'ms', direction: 'desc' }} empty={t('statistics.noVpnWasUsedIn')}
          columns={[
            { key: 'name', title: 'VPN', card: 'title', value: (v) => names.vpn(v.id, v.name) },
            { key: 'ms', title: t('statistics.timeInUse'), card: 'line', value: (v) => v.ms, render: (v) => <Two sub={t('statistics.ofTheTime', { x: Math.round(v.ms / all * 100) })}>{duration(v.ms)}</Two> },
            { key: 'data', title: t('statistics.data'), card: 'line', value: (v) => v.rx + v.tx, render: (v) => <Two sub={t('common.up2', { tx: size(v.tx) })}>{t('common.down2', { rx: size(v.rx) })}</Two> },
            { key: 'peak', title: t('statistics.busiest'), card: 'line', value: (v) => v.peak, render: (v) => (v.peak ? mbps(v.peak) : t('common.none')) },
            { key: 'speed', title: t('statistics.speedTest'), card: 'line', value: (v) => speed(v.id)?.mbps ?? -1, render: (v) => { const x = speed(v.id); return x?.mbps ? t('common.mbps', { mbps: x.mbps }) : x?.error ? t('common.failed') : t('statistics.noneYet'); } },
            { key: 'drops', title: t('statistics.dropped'), card: 'line', value: (v) => v.drops, render: (v) => <Two sub={[t('n.connection', { count: v.connects }), v.fails ? t('statistics.failed', { fails: v.fails }) : ''].filter(Boolean).join(', ')}>{v.drops ? t('n.time', { count: v.drops }) : t('statistics.never')}</Two> },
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
        <DataTable rows={d.clients} id={(c) => c.id} name={(c) => names.client(c.id)} openLabel={t('common.open')} onOpen={(c) => editor.open('clientstats', c.id)} sort={{ columnAccessor: 'data', direction: 'desc' }} empty={t('statistics.noClientMovedAnyData')}
          columns={[
            { key: 'name', title: t('common.client'), card: 'title', filter: 'text', value: (c) => names.client(c.id) },
            { key: 'data', title: t('statistics.data'), card: 'line', value: (c) => c.up + c.down, render: (c) => <Two sub={t('common.up', { up: size(c.up) })}>{t('common.down', { down: size(c.down) })}</Two> },
            { key: 'vpn', title: t('statistics.vpnsUsed'), card: 'line', value: (c) => share(c.vpn, names.vpn), render: (c) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{share(c.vpn, names.vpn) || t('statistics.notKnown')}</Text> },
            { key: 'ms', title: t('statistics.activeFor'), card: 'line', value: (c) => c.ms, render: (c) => duration(c.ms) },
            { key: 'hosts', title: t('statistics.hostnames'), card: 'line', value: (c) => c.hosts, render: (c) => (s.settings.stats.names || c.hosts ? number(c.hosts) : t('common.off')) },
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
      <Group justify="space-between"><Text size="sm" c="dimmed">{[t('statistics.differentHostnamesLookedUp', { total: number(d.total), x: t('n.time', { count: d.lookups }) }), d.total > d.list.length ? t('statistics.theMostUsedAreListed', { n: number(d.list.length) }) : ''].join(' ')}</Text><Switch label={t('statistics.groupByWebsite')} checked={group} onChange={(e) => setGroup(e.currentTarget.checked)} /></Group>
      <DataTable rows={rows} id={(h) => h.name} pageSize={one ? 10 : 25} sort={{ columnAccessor: 'n', direction: 'desc' }} empty={t('statistics.noHostnamesInThisPeriod')}
        columns={[
          { key: 'name', title: group ? t('statistics.website') : t('statistics.hostname'), card: 'title', filter: 'text', value: (h) => h.name, render: (h) => <span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{h.name}</span> },
          { key: 'n', title: t('statistics.lookups'), card: 'line', value: (h) => h.n, render: (h) => number(h.n) },
          ...(one ? [] : [{ key: 'by', title: t('common.clients'), card: 'line' as const, filter: 'text' as const, value: (h: Host) => Object.keys(h.by).map(names.client).join(', '), render: (h: Host) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{Object.entries(h.by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c]) => names.client(c)).join(', ')}{Object.keys(h.by).length > 4 && ` ${t('statistics.andMore', { n: Object.keys(h.by).length - 4 })}`}</Text> }]),
          { key: 'last', title: t('statistics.last'), card: 'line', value: (h) => h.last, render: (h) => ago(h.last) },
        ]} />
    </Stack>
  );
}
function NamesOff() {
  const nav = useNavigate();
  return <Alert color="gray" title={t('statistics.countingHostnamesIsOff')}><Group justify="space-between"><Text size="sm">{t('statistics.nothingNewIsAdded')}</Text><Button size="compact-sm" variant="default" onClick={() => void nav({ to: '/$page/$tab', params: { page: 'settings', tab: 'statistics' } })}>{t('statistics.openSettings')}</Button></Group></Alert>;
}
export function StatsNames() {
  const s = useStatus(), [days] = usePeriod(), { data: d, error } = useStats<Hosts>('names');
  return (
    <Stack>
      <Period />
      {!s.settings.stats.names && <NamesOff />}
      {Number(days) > s.settings.stats.keepNames && <Text size="sm" c="dimmed">{t('statistics.hostnamesAreKeptForSo', { x: t('n.day', { count: s.settings.stats.keepNames }) })}</Text>}
      {d ? <HostTable d={d} /> : <Wait error={error} />}
    </Stack>
  );
}

function VpnWindow({ id }: EditorProps) {
  const s = useStatus(), names = useNames(), { data: d, error } = useStats<VpnUse>('vpnStats', { id }), v = s.profiles.find((p) => p.id === id);
  const title = v?.name ?? (d?.sessions[0] ? names.vpn(id!, d.sessions[0].name) : t('statistics.deletedVpn'));
  if (!d) return <EditorWindow title={title}><Wait error={error} /></EditorWindow>;
  const good = d.speeds.filter((x) => x.mbps).map((x) => x.mbps!), sum = d.total;
  return (
    <EditorWindow title={title}>
      <Stack>
        <Period />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing={6}>
          <Stack gap={6}><Line label={t('statistics.totalTimeInUse')}>{duration(sum.ms ?? 0)}</Line><Line label={t('statistics.totalDownloaded')}>{size(sum.rx ?? 0)}</Line><Line label={t('statistics.totalUploaded')}>{size(sum.tx ?? 0)}</Line></Stack>
          <Stack gap={6}><Line label={t('common.connected')}>{t('n.time', { count: sum.connects ?? 0 })}</Line><Line label={t('statistics.dropped')}>{t('n.time', { count: sum.drops ?? 0 })}</Line><Line label={t('statistics.couldNotConnect')}>{t('n.time', { count: sum.fails ?? 0 })}</Line></Stack>
        </SimpleGrid>
        <Title order={5}>{t('statistics.dataEachDay')}</Title>
        <Columns label={t('statistics.dataEachDay')} bars={d.days.map((x) => ({ label: dayName(x.day), title: t('statistics.inUseFor2', { day: dayName(x.day, true), ms: duration(x.ms) }), parts: { rx: x.rx, tx: x.tx } }))} series={[{ key: 'rx', name: t('statistics.downloaded'), color: COLORS[0] }, { key: 'tx', name: t('statistics.uploaded'), color: COLORS[1] }]} format={size} />
        <Title order={5}>{t('statistics.publicIpAddressesItHas')}</Title>
        <DataTable rows={d.ips} id={(x) => x.ip} pageSize={10} sort={{ columnAccessor: 'last', direction: 'desc' }} empty={t('statistics.noneYet2')}
          columns={[
            { key: 'ip', title: t('common.address'), card: 'title', value: (x) => x.ip, render: (x) => <Two sub={x.country}>{x.ip}</Two> },
            { key: 'first', title: t('statistics.firstSeen'), card: 'line', value: (x) => x.first, render: (x) => dateTime(x.first) }, { key: 'last', title: t('statistics.lastSeen'), card: 'line', value: (x) => x.last, render: (x) => ago(x.last) },
            { key: 'times', title: t('statistics.connections'), card: 'line', value: (x) => x.times, render: (x) => x.times || t('statistics.onlyTested') },
          ]} />
        <Title order={5}>{t('common.speedTests')}</Title>
        {good.length > 0 && <Text size="sm" c="dimmed">{t('statistics.onAverageMbpsBestWorst', { x: Math.round(good.reduce((a, b) => a + b, 0) / good.length), x2: Math.max(...good), x3: Math.min(...good) })}</Text>}
        <Columns label={t('common.speedTests')} bars={d.speeds.slice(0, 40).reverse().map((x) => ({ label: dayName(x.t), title: (x.error ? `${dateTime(x.t)}: ${say(x.error)}` : `${x.ms ? t('statistics.msDelay', { t: dateTime(x.t), ms: x.ms }) : dateTime(x.t)}, ${x.via ?? 'Cloudflare'}`), parts: { n: x.mbps ?? 0 } }))} series={[{ key: 'n', name: t('common.speed'), color: COLORS[0] }]} format={(n) => t('statistics.mbps', { n: Math.round(n) })} />
        <Title order={5}>{t('statistics.whenItWasInUse')}</Title>
        <Sessions list={d.sessions} one />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('vpnstats', VpnWindow);

function ClientWindow({ id }: EditorProps) {
  const s = useStatus(), names = useNames(), { data: d, error } = useStats<ClientUse>('clientStats', { id }), c = s.clients.find((x) => x.id === id), title = c?.name ?? t('statistics.deletedClient');
  if (!d) return <EditorWindow title={title}><Wait error={error} /></EditorWindow>;
  return (
    <EditorWindow title={title}>
      <Stack>
        <Period />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing={6}>
          <Stack gap={6}><Line label={t('statistics.totalDownloaded')}>{size(c?.down ?? 0)}</Line><Line label={t('statistics.totalUploaded')}>{size(c?.up ?? 0)}</Line></Stack>
          <Stack gap={6}><Line label={t('common.lastActive')}>{ago(c?.last ?? 0)}</Line><Line label={t('statistics.lastUsedVpn')}>{c?.vpn ? names.vpn(c.vpn) : t('common.noneToday')}</Line></Stack>
        </SimpleGrid>
        <Title order={5}>{t('statistics.dataEachDay')}</Title>
        <Columns label={t('statistics.dataEachDay')} bars={d.days.map((x) => ({ label: dayName(x.day), title: dayName(x.day, true), parts: { down: x.down, up: x.up } }))} series={[{ key: 'down', name: t('statistics.downloaded'), color: COLORS[0] }, { key: 'up', name: t('statistics.uploaded'), color: COLORS[1] }]} format={size} />
        <Title order={5}>{t('statistics.whichVpnItUsed')}</Title>
        <DataTable rows={d.spells} id={(x) => `${x.from}-${x.vpn}`} pageSize={10} sort={{ columnAccessor: 'from', direction: 'desc' }} empty={t('statistics.itMovedNoDataIn')}
          columns={[
            { key: 'vpn', title: 'VPN', card: 'title', filter: 'select', value: (x) => names.vpn(x.vpn, x.name) },
            { key: 'from', title: t('common.from'), card: 'line', value: (x) => x.from, render: (x) => dateTime(x.from) }, { key: 'to', title: t('common.to'), card: 'line', value: (x) => x.to, render: (x) => time(x.to) },
            { key: 'data', title: t('statistics.data'), card: 'line', value: (x) => x.up + x.down, render: (x) => <Two sub={t('common.up', { up: size(x.up) })}>{t('common.down', { down: size(x.down) })}</Two> },
          ]} />
        <Title order={5}>{t('statistics.busyHours')}</Title>
        <Columns label={t('statistics.dataInEachHourOf')} bars={hours(d.hours)} series={[{ key: 'n', name: t('statistics.data'), color: COLORS[0] }]} format={size} />
        <Title order={5}>{t('statistics.hostnames')}</Title>
        {(!s.settings.stats.names || c?.names === false) && <Badge variant="light" color="gray" tt="none">{t('statistics.countingIsOff')}</Badge>}
        <HostTable d={d.hosts} one />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('clientstats', ClientWindow);
