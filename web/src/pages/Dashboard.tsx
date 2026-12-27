import { Alert, Button, Card, Group, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useStatus, type Status } from '../app/api';
import { ago, plural, size, time } from '../app/format';
import { backText, StateBadge, spareText, stateText } from '../app/state';
import { useEditor } from '../kit/EditorStack';
import { Line } from '../kit/parts';
import { UnknownDevices } from './Clients';
import { AllVpns } from './Vpns';

export const leakWord = (l: Status['lastLeak']) => (!l ? 'Never run' : l.leak ? 'Leak found' : l.ok ? 'Passed' : 'Incomplete');

function Warnings({ s }: { s: Status }) {
  const nav = useNavigate();
  const go = (tab: string, page = 'checks') => () => void nav({ to: '/$page/$tab', params: { page, tab } });
  const list: { color: string; title: string; text: string; label: string; go: () => void }[] = [];
  if (s.lastLeak?.leak) list.push({ color: 'red', title: 'The last leak test found a leak', text: 'Take devices off this gateway until the tests pass.', label: 'Open leak tests', go: go('leaks') });
  if (s.watch.leak) list.push({ color: 'red', title: 'The leak watch found a possible leak', text: `${s.watch.checks.filter((c) => !c.ok).map((c) => c.detail).join('. ')}.`, label: 'Open leak tests', go: go('leaks') });
  if (s.leaked) list.push({ color: 'red', title: `The backup block caught ${plural(s.leaked, 'packet')}`, text: 'The main firewall missed these. Nothing got out. Run the leak tests to find out more.', label: 'Open leak tests', go: go('leaks') });
  const full = s.profiles.filter((p) => p.enabled && p.quota?.full);
  if (full.length) list.push({ color: 'orange', title: full.length === 1 ? `"${full[0].name}" reached its data limit` : `${full.length} VPNs reached their data limit`, text: `Not used until a new period starts: ${full.map((p) => `${full.length > 1 ? `${p.name} ` : ''}${time(p.quota!.to)}`).join(', ')}.`, label: 'Open VPNs', go: () => void nav({ to: '/$page', params: { page: 'vpns' } }) });
  if (s.speed.pending) list.push({ color: 'yellow', title: 'The VPN in use is slow', text: `It may switch to "${s.speed.pending.name}" after another test at ${time(s.speed.pending.at)}.`, label: 'Open speed tests', go: go('speeds') });
  if (s.profiles.length && !s.settings.homeIp) list.push({ color: 'orange', title: 'Leak tests can\'t check DNS fully', text: 'Enter your home public IP, so they notice lookups that come from home.', label: 'Open network settings', go: go('network', 'settings') });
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
    { done: s.profiles.length > 0, text: 'Add a VPN file from your provider.', go: () => editor.open('vpn', null) },
    { done: !!s.settings.homeIp, text: 'Enter your home public IP, for the leak tests.', go: () => void nav({ to: '/$page/$tab', params: { page: 'settings', tab: 'network' } }) },
    { done: !!s.lastLeak?.ok, text: 'Run all leak tests before pointing anything at the gateway.', go: () => void nav({ to: '/$page/$tab', params: { page: 'checks', tab: 'leaks' } }) },
    { done: s.clients.length > 0, text: 'Add your first client.', go: () => editor.open('client', null) },
  ];
  return (
    <Card withBorder>
      <Title order={5} mb="xs">Getting started</Title>
      <Stack gap="xs">
        {steps.map((x, i) => (
          <Group key={x.text} justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap"><ThemeIcon size="sm" radius="xl" variant="light" color={x.done ? 'green' : undefined}><Text size="xs" fw={600}>{i + 1}</Text></ThemeIcon><Text size="sm" c={x.done ? 'dimmed' : undefined}>{x.text}{x.done && ' Done.'}</Text></Group>
            {!x.done && <Button size="compact-sm" variant="light" onClick={x.go}>Open</Button>}
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

export function Dashboard() {
  const s = useStatus(), nav = useNavigate();
  const vpn = s.profiles.find((p) => p.current), active = s.clients.filter((c) => c.access.open).length;
  return (
    <Stack>
      <Warnings s={s} />
      {(!s.profiles.length || !s.clients.length) && <FirstSteps s={s} />}
      <UnknownDevices />
      <Card withBorder>
        <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
          <Stack gap={4} style={{ minWidth: 0 }}><Group gap="xs"><Title order={4}>{vpn ? vpn.name : !s.enabled ? 'All VPNs are off' : 'No VPN connected'}</Title><StateBadge s={s} /></Group><Text size="sm" c="dimmed">{stateText(s)}{s.failback && ` ${backText(s.failback)}`}</Text></Stack>
          <AllVpns />
        </Group>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xl" verticalSpacing={6}>
          <Stack gap={6}>
            <Line label="Public IP">{s.publicIp ? `${s.publicIp}${s.country ? ` (${s.country})` : ''}` : 'None'}</Line>
            <Line label="Connected">{s.state === 'connected' ? ago(s.since) : 'No'}</Line>
            {s.spare && <Line label="Hot spare">{spareText(s.spare)}</Line>}
            <Line label="DNS lookups go to">{s.dns.upstream || 'Nowhere, they are blocked'}</Line>
          </Stack>
          <Stack gap={6}>
            <Line label="Downloaded this connection">{s.rx ? size(s.rx) : 'Nothing yet'}</Line>
            <Line label="Uploaded this connection">{s.tx ? size(s.tx) : 'Nothing yet'}</Line>
            <Line label="Caught by backup block">{plural(s.leaked, 'packet')}</Line>
          </Stack>
        </SimpleGrid>
      </Card>
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <Tile label="VPNs" value={s.profiles.length} sub={plural(s.profiles.filter((p) => p.result && !p.result.ok).length, 'failed at the last try', 'failed at the last try')} page="vpns" />
        <Tile label="Clients" value={s.clients.length} sub={`${active} with access now`} page="clients" />
        <Tile label="Last leak test" value={leakWord(s.lastLeak)} sub={s.lastLeak ? ago(s.lastLeak.t) : 'Run one before using the gateway'} page="checks" tab="leaks" />
        <Tile label="Leak watch" value={!s.settings.leakWatch ? 'Off' : !s.watch.t ? 'Not yet' : s.watch.leak ? 'Leak' : s.watch.ok ? 'No leaks' : 'Problem'} sub={!s.settings.leakWatch ? 'Turn it on under Checks, Schedule' : s.watch.t ? `Looked ${ago(s.watch.t).toLowerCase()}` : 'Looks soon after the gateway starts'} page="checks" tab="leaks" />
      </SimpleGrid>
      {s.events.length > 0 && (
        <Card withBorder>
          <Group justify="space-between" mb="xs"><Title order={5}>Recent activity</Title><Button size="compact-xs" variant="subtle" onClick={() => void nav({ to: '/$page', params: { page: 'activity' } })}>Open</Button></Group>
          <Events list={s.events.slice(0, 5)} />
        </Card>
      )}
    </Stack>
  );
}
export const Events = ({ list }: { list: Status['events'] }) => <Stack gap={6}>{list.map((e, i) => <Group key={`${e.t}-${i}`} gap="sm" wrap="nowrap" align="baseline"><Text size="xs" c="dimmed" miw={64} style={{ flexShrink: 0 }}>{time(e.t)}</Text><Text size="sm" style={{ overflowWrap: 'anywhere' }}>{e.m}</Text></Group>)}</Stack>;
