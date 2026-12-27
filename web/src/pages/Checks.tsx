import { Alert, Badge, Button, Card, Group, Loader, NumberInput, Select, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, refresh, useStatus, type Check, type History, type LeakRun, type Settings, type Speed, type Status, type TestResult } from '../app/api';
import { ago, dateTime, time } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, useForm, useUnsaved } from '../kit/form';
import { info } from '../kit/parts';
import { about } from '../text';
import { loads } from './Providers';
import { between, SaveBar, saveSettings, type Num } from './Settings';
import { AtTime } from './Switching';

/** Fetched again whenever the gateway says that something was added. */
function useHistory() {
  const { histAt } = useStatus();
  return useQuery({ queryKey: ['history', histAt], queryFn: () => api<History>('history'), placeholderData: (old) => old });
}
const word = (c: Check) => (c.skipped ? ['Not run', 'gray'] : c.ok ? ['Passed', 'green'] : c.leak ? ['Leak', 'red'] : ['Problem', 'orange']);
function Results({ list }: { list: TestResult[] }) {
  return list.map((g) => (
    <div key={g.title}>
      {g.title && <Text size="sm" fw={600} mb={6}>{g.title}</Text>}
      <Stack gap={6}>
        {g.checks.map((c, i) => { const [w, color] = word(c); return (
          <Group key={i} gap="sm" wrap="nowrap" align="flex-start"><Badge variant="light" tt="none" color={color} miw={76} style={{ flexShrink: 0 }}>{w}</Badge><div><Text size="sm">{c.name}</Text>{c.detail && <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{c.detail}</Text>}</div></Group>
        ); })}
      </Stack>
    </div>
  ));
}
const verdict = (r: LeakRun) => (r.leak ? 'Leak found' : r.ok ? 'Passed' : 'Incomplete');
const Verdict = ({ r }: { r: LeakRun }) => <Badge variant="light" tt="none" color={r.leak ? 'red' : r.ok ? 'green' : 'orange'}>{verdict(r)}</Badge>;

function LeakRunWindow({ id }: EditorProps) {
  const { data } = useHistory(), run = data?.leaks.find((r) => String(r.t) === id);
  return (
    <EditorWindow title={run ? `Leak test, ${dateTime(run.t)}` : 'Leak test'}>
      {run ? <Stack><Group gap="xs"><Verdict r={run} /><Text size="sm" c="dimmed">{run.auto ? 'Started by the schedule' : 'Started by you'}{run.vpn && `, on "${run.vpn}"`}</Text></Group><Results list={run.list} /></Stack> : data ? <Text size="sm">This result is no longer kept.</Text> : <Loader size="sm" />}
    </EditorWindow>
  );
}
registerEditor('leak', LeakRunWindow);

const TESTS = [
  { id: 'current', label: 'Check now', text: 'Tests the connection as it is. Interrupts nothing.' },
  { id: 'drop', label: 'VPN fails', text: 'Cuts the tunnel without warning.' },
  { id: 'switching', label: 'Switch VPNs', text: 'Goes through every VPN in the list.' },
  { id: 'none', label: 'No VPN', text: 'Turns the VPN off for a moment.' },
];
/** The quick look every few minutes, and what it found before. */
function Watch() {
  const s = useStatus(), w = s.watch, { data } = useHistory(), past = data?.watch ?? [], every = s.settings.leakWatch;
  return (
    <Card withBorder>
      <Group justify="space-between" mb="xs"><Title order={5}>Leak watch</Title><Badge variant="light" tt="none" color={!every || !w.t ? 'gray' : w.leak ? 'red' : w.ok ? 'green' : 'orange'}>{!every ? 'Off' : !w.t ? 'Not looked yet' : w.leak ? 'Leak' : w.ok ? 'No leaks' : 'Problem'}</Badge></Group>
      <Text size="sm" c="dimmed" mb={w.checks.length ? 'sm' : 0}>{every ? `Looks every ${every} minutes without interrupting anything.${w.t ? ` Last time: ${ago(w.t).toLowerCase()}.` : ''}` : 'Turn it on under Schedule.'}</Text>
      {w.checks.length > 0 && <Results list={[{ title: '', ok: w.ok, checks: w.checks }]} />}
      {past.length > 0 && <Stack gap={4} mt="md"><Text size="sm" fw={600}>Found before</Text>{past.slice(0, 5).map((x) => <Text key={x.t} size="sm">{dateTime(x.t)}{x.vpn && `, on "${x.vpn}"`}: {x.checks.map((c) => c.detail).join('. ')}</Text>)}</Stack>}
    </Card>
  );
}
export function Leaks() {
  const s = useStatus(), t = s.tests, { data, isLoading } = useHistory(), confirm = useConfirm(), editor = useEditor();
  const why = (id: string) => (t.running ? 'A test is running' : id === 'switching' && s.profiles.length < 2 ? 'Add a second VPN first' : ['current', 'drop'].includes(id) && s.state !== 'connected' ? 'Connect a VPN first' : '');
  const run = async (which: string[]) => {
    if (which.some((x) => x !== 'current') && !(await confirm({ title: which.length > 1 ? 'Run all leak tests?' : 'Run this leak test?', body: 'It interrupts the VPN for all clients for up to a few minutes. They are blocked in between.', confirmLabel: 'Run' }))) return;
    await act(async () => { await api('test', { which }); await refresh(); });
  };
  const possible = TESTS.map((x) => x.id).filter((x) => !why(x));
  return (
    <Stack>
      <Card withBorder>
        <Group justify="space-between" mb="xs"><Title order={5}>Run a test</Title><Button loading={t.running} disabled={!possible.length} onClick={() => void run(possible)}>Run all</Button></Group>
        <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
          {TESTS.map((x) => <Stack key={x.id} gap={4} align="flex-start"><Button variant="light" disabled={!!why(x.id)} title={why(x.id) || undefined} onClick={() => void run([x.id])}>{x.label}</Button><Text size="xs" c="dimmed">{x.text}{!t.running && why(x.id) && ` ${why(x.id)}.`}</Text></Stack>)}
        </SimpleGrid>
        {t.running && <Group gap="xs" mt="md" role="status"><Loader size="xs" /><Text size="sm">Running: {t.step}</Text></Group>}
      </Card>
      <Watch />
      {t.list.length > 0 && <Card withBorder><Title order={5} mb="xs">{t.running ? 'Results so far' : `Results from ${time(t.at)}`}</Title><Stack><Results list={t.list} /></Stack></Card>}
      <Text size="sm" c="dimmed">{s.settings.leakEvery ? `Runs by itself every ${s.settings.leakEvery} hours.` : 'Automatic leak checks are off.'} The latest 100 results are shown.</Text>
      <DataTable rows={data?.leaks ?? []} loading={isLoading} id={(r) => String(r.t)} name={(r) => dateTime(r.t)} pageSize={25} sort={{ columnAccessor: 't', direction: 'desc' }} openLabel="Open" onOpen={(r) => editor.open('leak', String(r.t))} empty="No leak tests yet. Run all of them before pointing anything at the gateway."
        columns={[
          { key: 't', title: 'When', card: 'title', value: (r) => r.t, render: (r) => dateTime(r.t) },
          { key: 'ok', title: 'Result', card: 'badge', filter: 'select', value: verdict, render: (r) => <Verdict r={r} /> },
          { key: 'vpn', title: 'VPN', card: 'line', filter: 'select', value: (r) => r.vpn || 'None' },
          { key: 'by', title: 'Started by', card: 'line', filter: 'select', value: (r) => (r.auto ? 'Schedule' : 'You') },
          { key: 'tests', title: 'Tests', value: (r) => r.list.length },
        ]} />
    </Stack>
  );
}

/** Why no speed test can start now, or nothing. */
export const noSpeedTest = (s: Status) => (s.speed.running ? 'A speed test is running' : s.state !== 'connected' ? 'Connect a VPN first' : s.tests.running ? 'Wait for the leak test to finish' : '');
export function Speeds() {
  const s = useStatus(), sp = s.speed, { data, isLoading } = useHistory();
  const why = noSpeedTest(s), main = s.settings.speed.source, [vpn, setVpn] = useState(''), [source, setSource] = useState('');
  const from = sp.sources.find((x) => x.id === source) ?? sp.sources.find((x) => x.id === main), one = s.profiles.find((p) => p.id === vpn);
  return (
    <Stack>
      {sp.pending && <Alert color="yellow" title="The VPN in use is slow">It may switch to "{sp.pending.name}" after another test at {time(sp.pending.at)}.</Alert>}
      <Card withBorder>
        <Title order={5}>Run a test</Title>
        <Text size="sm" c="dimmed">{from ? `${loads(from)} through ${one ? `"${one.name}"` : 'each VPN'}, without interrupting clients.` : ''}{from && from.id !== main ? ' The result is only for you to see. It doesn\'t change which VPN is best.' : ''}</Text>
        <Group align="flex-end" mt="xs">
          <Select label="VPN" allowDeselect={false} w={{ base: '100%', xs: 220 }} data={[{ value: '', label: 'All that are switched on' }, ...s.profiles.map((p) => ({ value: p.id, label: p.name }))]} value={one ? vpn : ''} onChange={(v) => setVpn(v ?? '')} />
          <Select label="Provider" allowDeselect={false} w={{ base: '100%', xs: 220 }} data={sp.sources.map((x) => ({ value: x.id, label: x.id === main ? `${x.name} (main)` : x.name }))} value={from?.id ?? null} onChange={(v) => setSource(v ?? '')} />
          <Button loading={!!sp.running} disabled={!!why} title={why || undefined} onClick={() => void act(async () => { await api('speedNow', { ...(one ? { id: one.id } : {}), ...(from ? { source: from.id } : {}) }); await refresh(); })}>{one ? 'Test speed' : 'Test speeds'}</Button>
        </Group>
        <Text size="sm" c="dimmed" mt="xs" role="status">{sp.running ? `Testing "${sp.running}"…` : why ? `${why}.` : sp.next ? `The next test runs by itself: ${time(sp.next)}.` : 'Automatic speed tests are off.'}</Text>
      </Card>
      <DataTable rows={data?.speeds ?? []} loading={isLoading} id={(r: Speed) => `${r.t}-${r.id}`} pageSize={25} sort={{ columnAccessor: 't', direction: 'desc' }} empty="No speed tests yet."
        columns={[
          { key: 'name', title: 'VPN', card: 'title', filter: 'select', value: (r) => r.name },
          { key: 'mbps', title: 'Speed', card: 'badge', value: (r) => r.mbps ?? -1, render: (r) => (r.error ? <Badge variant="light" color="red" tt="none">Failed</Badge> : `${r.mbps} Mbps`) },
          { key: 'via', title: 'Provider', card: 'line', filter: 'select', value: (r) => r.via ?? 'Cloudflare' },
          { key: 'ms', title: 'Delay', card: 'line', value: (r) => r.ms ?? -1, render: (r) => (r.error || !r.ms ? 'None' : `${r.ms} ms`) },
          { key: 't', title: 'When', card: 'line', value: (r) => r.t, render: (r) => dateTime(r.t) },
          { key: 'error', title: 'Note', card: 'line', value: (r) => r.error ?? '', render: (r) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{r.error || (r.auto ? 'By schedule' : 'By you')}</Text> },
        ]} />
    </Stack>
  );
}

const ZONES: string[] = [...new Set([...(Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone'), Intl.DateTimeFormat().resolvedOptions().timeZone])];
export function Schedule() {
  const s = useStatus().settings;
  const f = useForm<{ leakEvery: Num; leakWatch: Num; timezone: string; mode: string; at: string; every: Num; }>({ leakEvery: s.leakEvery, leakWatch: s.leakWatch, timezone: s.timezone, mode: s.speed.mode, at: s.speed.at, every: s.speed.every }, {
    leakEvery: (d) => between(d.leakEvery, 0, 168, 'Hours between leak checks'), leakWatch: (d) => between(d.leakWatch, 0, 60, 'Minutes between looks'), every: (d) => between(d.every, 1, 168, 'Hours between speed tests'),
  });
  useUnsaved(f.dirty);
  const num = (k: 'leakEvery' | 'leakWatch' | 'every') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">What the gateway tests by itself. None of it interrupts clients.</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput {...info('Leak check every', about.leakEvery)} suffix=" hours" min={0} max={168} {...num('leakEvery')} />
          <NumberInput {...info('Leak watch every', about.leakWatch)} suffix=" minutes" min={0} max={60} {...num('leakWatch')} />
          <Select {...info('Speed tests', about.speedEvery)} allowDeselect={false} data={[{ value: 'daily', label: 'Once a day' }, { value: 'hours', label: 'Every few hours' }, { value: 'off', label: 'Only when I start one' }]} value={f.d.mode} onChange={(v) => f.set({ mode: v ?? 'daily' })} />
          {f.d.mode === 'daily' && <AtTime value={f.d.at} error={f.errors.at} onChange={(at) => f.set({ at })} />}
          {f.d.mode === 'hours' && <NumberInput label="Speed test every" suffix=" hours" min={1} max={168} {...num('every')} />}
          <Select {...info('Time zone', about.timezone)} searchable clearable placeholder="The container's own" data={ZONES} value={f.d.timezone || null} error={f.errors.timezone} onChange={(v) => f.set({ timezone: v ?? '' })} />
        </SimpleGrid>
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings((): Partial<Settings> => ({ leakEvery: Number(d.leakEvery), leakWatch: Number(d.leakWatch), timezone: d.timezone, speed: { ...s.speed, mode: d.mode, at: d.at, every: Number(d.every) } }))} />
    </Card>
  );
}
