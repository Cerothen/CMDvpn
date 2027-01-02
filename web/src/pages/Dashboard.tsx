import { Alert, Button, Card, Group, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useStatus, type Status } from '../app/api';
import { ago, agoMid, size, time } from '../app/format';
import { connectedVpns } from '../app/Ips';
import { backText, StateBadge, spareText, stateText } from '../app/state';
import { useEditor } from '../kit/EditorStack';
import { Line } from '../kit/parts';
import { UnknownDevices } from './Clients';
import { AllVpns } from './Vpns';
import { dnsFailure, lookupsNow } from './Lookups';
import { t } from '../i18n';
import { say } from '../app/gateway';

export const leakWord = (l: Status['lastLeak']) => (!l ? t('dashboard.neverRun') : l.dismissed ? t('checks.falseAlarm') : l.leak ? t('common.leakFound') : l.ok ? t('common.passed') : t('common.incomplete'));

function Warnings({ s }: { s: Status }) {
  const nav = useNavigate();
  const go = (tab: string, page = 'checks') => () => void nav({ to: '/$page/$tab', params: { page, tab } });
  const list: { color: string; title: string; text: string; label: string; go: () => void }[] = [];
  if (s.lastLeak?.leak) list.push({ color: 'red', title: t('dashboard.theLastLeakTestFound'), text: t('dashboard.takeDevicesOffThisGateway'), label: t('dashboard.openLeakTests'), go: go('leaks') });
  if (s.watch.leak) list.push({ color: 'red', title: t('dashboard.theLeakWatchFoundA'), text: `${s.watch.checks.filter((c) => !c.ok).map((c) => say(c.detail)).join('. ')}.`, label: t('dashboard.openLeakTests'), go: go('leaks') });
  if (s.leaked) list.push({ color: 'red', title: t('dashboard.blockCaught', { count: s.leaked }), text: t('dashboard.theMainFirewallMissedThese'), label: t('dashboard.openLeakTests'), go: go('leaks') });
  if (s.dns.failing.length) list.push({ color: 'red', title: t('lookups.encryptedDnsFails'), text: t('lookups.blockedUntilItWorks', { error: s.dns.failing.map(dnsFailure).join('. ') }), label: t('lookups.openDnsSettings'), go: go('dns', 'settings') });
  const full = s.profiles.filter((p) => p.enabled && p.quota?.full);
  if (full.length) list.push({ color: 'orange', title: full.length === 1 ? t('dashboard.reachedItsDataLimit', { name: full[0].name }) : t('dashboard.vpnsReachedTheirDataLimit', { n: full.length }), text: t('dashboard.notUsedUntilANew', { x: full.map((p) => `${full.length > 1 ? `${p.name} ` : ''}${time(p.quota!.to)}`).join(', ') }), label: t('dashboard.openVpns'), go: () => void nav({ to: '/$page', params: { page: 'vpns' } }) });
  const stuck = s.enabled ? s.clients.filter((c) => c.via && c.path.state === 'blocked') : [];
  if (stuck.length) list.push({ color: 'orange', title: t('dashboard.clientsBlocked', { count: stuck.length }), text: t('dashboard.noneOfTheirVpns', { names: [stuck.slice(0, 10).map((c) => c.name).join(', '), stuck.length > 10 ? t('statistics.andMore', { n: stuck.length - 10 }) : ''].filter(Boolean).join(' ') }), label: t('dashboard.openGroups'), go: go('groups', 'vpns') });
  if (s.speed.pending) list.push({ color: 'yellow', title: t('common.theVpnInUseIs'), text: t('common.itMaySwitchToAfter', { name: s.speed.pending.name, at: time(s.speed.pending.at) }), label: t('dashboard.openSpeedTests'), go: go('speeds') });
  if (s.profiles.length && !s.settings.homeIp) list.push({ color: 'orange', title: t('dashboard.leakTestsCantCheckDns'), text: t('dashboard.enterYourHomePublicIp'), label: t('dashboard.openNetworkSettings'), go: go('network', 'settings') });
  return list.map((w) => <Alert key={w.title} color={w.color} title={w.title}><Group justify="space-between" gap="sm"><Text size="sm">{w.text}</Text><Button size="compact-sm" variant="default" onClick={w.go}>{w.label}</Button></Group></Alert>);
}

function Tile({ label, value, sub, page, tab }: { label: string; value: ReactNode; sub: string; page: string; tab?: string }) {
  const nav = useNavigate();
  return (
    <Card withBorder component="button" ta="left" style={{ cursor: 'pointer', color: 'inherit' }} onClick={() => void (tab ? nav({ to: '/$page/$tab', params: { page, tab } }) : nav({ to: '/$page', params: { page } }))}>
      <Text size="sm" c="dimmed">{label}</Text><Text fz={26} fw={600} ff="heading" lh={1.3}>{value}</Text><Text size="xs" c="dimmed">{sub}</Text>
    </Card>
  );
}

function FirstSteps({ s }: { s: Status }) {
  const nav = useNavigate(), editor = useEditor();
  const steps = [
    { done: s.profiles.length > 0, text: t('dashboard.addAVpnFileFrom'), go: () => editor.open('vpn', null) },
    { done: !!s.settings.homeIp, text: t('dashboard.enterYourHomePublicIp2'), go: () => void nav({ to: '/$page/$tab', params: { page: 'settings', tab: 'network' } }) },
    { done: !!s.lastLeak?.ok, text: t('dashboard.runAllLeakTestsBefore'), go: () => void nav({ to: '/$page/$tab', params: { page: 'checks', tab: 'leaks' } }) },
    { done: s.clients.length > 0, text: t('dashboard.addYourFirstClient'), go: () => editor.open('client', null) },
  ];
  return (
    <Card withBorder>
      <Title order={5} mb="xs">{t('dashboard.gettingStarted')}</Title>
      <Stack gap="xs">
        {steps.map((x, i) => (
          <Group key={x.text} justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap"><ThemeIcon size="sm" radius="xl" variant="light" color={x.done ? 'green' : undefined}><Text size="xs" fw={600}>{i + 1}</Text></ThemeIcon><Text size="sm" c={x.done ? 'dimmed' : undefined}>{x.done ? `${x.text} ${t('dashboard.done')}` : x.text}</Text></Group>
            {!x.done && <Button size="compact-sm" variant="light" onClick={x.go}>{t('common.open')}</Button>}
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

export function Dashboard() {
  const s = useStatus(), nav = useNavigate();
  const vpn = s.profiles.find((p) => p.current), active = s.clients.filter((c) => c.access.open).length, connected = connectedVpns(s);
  return (
    <Stack>
      <Warnings s={s} />
      {(!s.profiles.length || !s.clients.length) && <FirstSteps s={s} />}
      <UnknownDevices />
      <Card withBorder>
        <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
          <Stack gap={4} style={{ minWidth: 0 }}><Group gap="xs"><Title order={4}>{vpn ? vpn.name : !s.enabled ? t('dashboard.allVpnsAreOff') : t('dashboard.noVpnConnected')}</Title><StateBadge s={s} /></Group><Text size="sm" c="dimmed">{stateText(s)}{s.failback && ` ${backText(s.failback)}`}</Text></Stack>
          <AllVpns />
        </Group>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing={6}>
          <Stack gap={6}>
            <Line label={t('common.publicIp')}>{s.publicIp ? `${s.publicIp}${s.country ? ` (${s.country})` : ''}` : t('common.none')}</Line>
            <Line label={t('common.connected')}>{s.state === 'connected' ? ago(s.since) : t('dashboard.no')}</Line>
            {s.spare && <Line label={t('common.hotSpare')}>{spareText(s.spare)}</Line>}
            <Line label={t('dashboard.dnsLookupsGoTo')}><span style={{ overflowWrap: 'anywhere' }}>{s.dns.upstream && (s.dns.secure ? lookupsNow(s) : s.dns.upstream) || t('dashboard.nowhereTheyAreBlocked')}</span></Line>
          </Stack>
          <Stack gap={6}>
            <Line label={t('dashboard.downloadedThisConnection')}>{s.rx ? size(s.rx) : t('dashboard.nothingYet')}</Line>
            <Line label={t('dashboard.uploadedThisConnection')}>{s.tx ? size(s.tx) : t('dashboard.nothingYet')}</Line>
            <Line label={t('dashboard.caughtByBackupBlock')}>{t('n.packet', { count: s.leaked })}</Line>
          </Stack>
        </SimpleGrid>
      </Card>
      {connected.length > 1 && (
        <Card withBorder>
          <Title order={5} mb="xs">{t('dashboard.connectedVpns')}</Title>
          <Stack gap={6}>{connected.map((v) => <Line key={v.id} label={v.spare ? `${v.name} (${t('common.hotSpare')})` : v.name}>{v.ip || t('shell.notKnown')}</Line>)}</Stack>
        </Card>
      )}
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <Tile label={t('nav.vpns')} value={s.profiles.length} sub={t('dashboard.failedLast', { count: s.profiles.filter((p) => p.result && !p.result.ok).length })} page="vpns" />
        <Tile label={t('common.clients')} value={s.clients.length} sub={t('dashboard.withAccessNow', { active })} page="clients" />
        <Tile label={t('dashboard.lastLeakTest')} value={leakWord(s.lastLeak)} sub={s.lastLeak ? ago(s.lastLeak.t) : t('dashboard.runOneBeforeUsingThe')} page="checks" tab="leaks" />
        <Tile label={t('common.leakWatch')} value={!s.settings.leakWatch ? t('common.off') : !s.watch.t ? t('dashboard.notYet') : s.watch.dismissed ? t('checks.falseAlarm') : s.watch.leak ? t('common.leak') : s.watch.ok ? t('common.noLeaks') : t('common.problem')} sub={!s.settings.leakWatch ? t('dashboard.turnItOnUnderChecks') : s.watch.t ? t('dashboard.looked', { t: agoMid(s.watch.t) }) : t('dashboard.looksSoonAfterTheGateway')} page="checks" tab="leaks" />
      </SimpleGrid>
      {s.events.length > 0 && (
        <Card withBorder>
          <Group justify="space-between" mb="xs"><Title order={5}>{t('dashboard.recentActivity')}</Title><Button size="compact-xs" variant="subtle" onClick={() => void nav({ to: '/$page', params: { page: 'activity' } })}>{t('common.open')}</Button></Group>
          <Events list={s.events.slice(0, 5)} />
        </Card>
      )}
    </Stack>
  );
}
const Events = ({ list }: { list: Status['events'] }) => <Stack gap={6}>{list.map((e, i) => <Group key={`${e.t}-${i}`} gap="sm" wrap="nowrap" align="baseline"><Text size="xs" c="dimmed" miw={64} style={{ flexShrink: 0 }}>{time(e.t)}</Text><div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><Text size="sm" c={e.level === 'error' ? 'red' : undefined}>{say(e.m)}</Text>{e.why && <Text size="xs" c="dimmed">{say(e.why)}</Text>}</div></Group>)}</Stack>;
