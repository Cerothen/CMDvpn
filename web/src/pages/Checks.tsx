import { Alert, Badge, Button, Card, Group, Loader, NumberInput, Select, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, refresh, useStatus, type Check, type History, type LeakRun, type Settings, type Speed, type Status, type TestResult } from '../app/api';
import { agoMid, dateTime, time } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, useForm, useUnsaved } from '../kit/form';
import { CopyBlock } from '../kit/parts';
import { info } from '../help/help';
import { loads } from './Providers';
import { between, SaveBar, saveSettings, type Num } from './Settings';
import { AtTime } from './Switching';
import { t } from '../i18n';
import { say } from '../app/gateway';
import { Option } from '../kit/Option';

/** Fetched again whenever the gateway says that something was added. */
function useHistory() {
  const { histAt } = useStatus();
  return useQuery({ queryKey: ['history', histAt], queryFn: () => api<History>('history'), placeholderData: (old) => old });
}
const word = (c: Check) => (c.skipped ? [t('checks.notRun'), 'gray'] : c.ok ? [t('common.passed'), 'green'] : c.leak ? [t('common.leak'), 'red'] : [t('common.problem'), 'orange']);
function Results({ list }: { list: TestResult[] }) {
  return list.map((g) => (
    <div key={g.title}>
      {g.title && <Text size="sm" fw={600} mb={6}>{say(g.title)}</Text>}
      <Stack gap={6}>
        {g.checks.map((c, i) => { const [w, color] = word(c); return (
          <Group key={i} gap="sm" wrap="nowrap" align="flex-start"><Badge variant="light" tt="none" color={color} miw={76} style={{ flexShrink: 0 }}>{w}</Badge><div><Text size="sm">{say(c.name)}</Text>{c.detail && <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{say(c.detail)}</Text>}</div></Group>
        ); })}
      </Stack>
    </div>
  ));
}
const verdict = (r: LeakRun) => (r.dismissed ? t('checks.falseAlarm') : r.leak ? t('common.leakFound') : r.ok ? t('common.passed') : t('common.incomplete'));
const Verdict = ({ r }: { r: LeakRun }) => <Badge variant="light" tt="none" color={r.dismissed ? 'gray' : r.leak ? 'red' : r.ok ? 'green' : 'orange'}>{verdict(r)}</Badge>;
/** Marks a result as a false alarm, so it no longer counts as a leak, or takes that back. */
export const judge = (kind: 'leaks' | 'watch', r: { t: number; dismissed?: boolean }) => act(async () => { await api('dismiss', { kind, t: r.t, on: !r.dismissed }); await refresh(); });
function Judge({ kind, r }: { kind: 'leaks' | 'watch'; r: { t: number; dismissed?: boolean; log?: boolean } }) {
  const editor = useEditor();
  return <Group gap="xs">{r.log && <Button size="compact-sm" variant="default" onClick={() => editor.open('testLog', `${kind} ${r.t}`)}>{t('checks.viewLog')}</Button>}<Button size="compact-sm" variant="default" style={{ flexShrink: 0 }} onClick={() => void judge(kind, r)}>{r.dismissed ? t('checks.countItAgain') : t('checks.markAsFalseAlarm')}</Button></Group>;
}
function TestLogWindow({ id }: EditorProps) {
  const [kind, at] = (id ?? '').split(' '), { data, error } = useQuery({ queryKey: ['testLog', id], queryFn: () => api<{ text: string }>('testLog', { kind, t: Number(at) }), retry: false });
  return (
    <EditorWindow title={t('checks.logOf', { t: dateTime(Number(at)) })}>
      {data ? <Stack><Text size="sm" c="dimmed">{t('checks.theLogMayShow')}</Text><CopyBlock value={data.text} tall /></Stack> : error ? <Text size="sm">{say(error.message)}</Text> : <Loader size="sm" />}
    </EditorWindow>
  );
}
registerEditor('testLog', TestLogWindow);

function LeakRunWindow({ id }: EditorProps) {
  const { data } = useHistory(), run = data?.leaks.find((r) => String(r.t) === id);
  return (
    <EditorWindow title={run ? t('checks.leakTest', { t: dateTime(run.t) }) : t('common.leakTest')}>
      {run ? <Stack><Group gap="xs"><Verdict r={run} /><Text size="sm" c="dimmed">{[run.auto ? t('checks.startedByTheSchedule') : t('checks.startedByYou'), run.vpn && t('checks.on', { vpn: run.vpn })].filter(Boolean).join(', ')}</Text>{!run.ok && <Judge kind="leaks" r={run} />}</Group><Results list={run.list} /></Stack> : data ? <Text size="sm">{t('checks.thisResultIsNoLonger')}</Text> : <Loader size="sm" />}
    </EditorWindow>
  );
}
registerEditor('leak', LeakRunWindow);

const TESTS = () => [
  { id: 'current', label: t('common.checkNow'), text: t('checks.testsTheConnectionAsIt') },
  { id: 'drop', label: t('checks.vpnFails'), text: t('checks.cutsTheTunnelWithoutWarning') },
  { id: 'switching', label: t('checks.switchVpns'), text: t('checks.goesThroughEveryVpnIn') },
  { id: 'groups', label: t('checks.groups'), text: t('checks.sendsTrafficAsAClient') },
  { id: 'groupDrop', label: t('checks.groupVpnFails'), text: t('checks.cutsTheTunnelOfEach') },
  { id: 'none', label: t('common.noVpn'), text: t('checks.turnsTheVpnOffFor') },
];
/** The quick look every few minutes, and what it found before. */
function Watch() {
  const s = useStatus(), w = s.watch, { data } = useHistory(), past = data?.watch ?? [], every = s.settings.leakWatch;
  return (
    <Card withBorder>
      <Group justify="space-between" mb="xs"><Title order={5}>{t('common.leakWatch')}</Title><Badge variant="light" tt="none" color={!every || !w.t || w.dismissed ? 'gray' : w.leak ? 'red' : w.ok ? 'green' : 'orange'}>{!every ? t('common.off') : !w.t ? t('checks.notLookedYet') : w.dismissed ? t('checks.falseAlarm') : w.leak ? t('common.leak') : w.ok ? t('common.noLeaks') : t('common.problem')}</Badge></Group>
      <Text size="sm" c="dimmed" mb={w.checks.length ? 'sm' : 0}>{every ? [t('checks.looksEveryMinutesWithoutInterrupting', { every }), w.t ? t('checks.lastTime', { t: agoMid(w.t) }) : ''].join(' ') : t('checks.turnItOnUnderSchedule')}</Text>
      {w.checks.length > 0 && <Results list={[{ title: '', ok: w.ok, checks: w.checks }]} />}
      {past.length > 0 && <Stack gap={8} mt="md"><Text size="sm" fw={600}>{t('checks.foundBefore')}</Text>{past.slice(0, 5).map((x) => <Group key={x.t} justify="space-between" align="flex-start" gap="xs"><Text size="sm" c={x.dismissed ? 'dimmed' : undefined} flex="1 1 240px">{x.dismissed && `${t('checks.falseAlarm')}. `}{[dateTime(x.t), x.vpn && t('checks.on', { vpn: x.vpn })].filter(Boolean).join(', ')}: {x.checks.map((c) => say(c.detail)).join('. ')}</Text><Judge kind="watch" r={x} /></Group>)}</Stack>}
    </Card>
  );
}
export function Leaks() {
  const s = useStatus(), now = s.tests, { data, isLoading } = useHistory(), confirm = useConfirm(), editor = useEditor();
  const why = (id: string) => (now.running ? t('checks.aTestIsRunning') : id === 'switching' && s.profiles.length < 2 ? t('checks.addASecondVpnFirst') : ['current', 'drop'].includes(id) && s.state !== 'connected' ? t('checks.connectAVpnFirst') : id === 'groupDrop' && !s.clients.some((c) => c.via && c.path.state === 'connected' && c.path.vpn !== s.current) ? t('checks.noClientUsesAnotherVpn') : '');
  const run = async (which: string[]) => {
    if (which.some((x) => !['current', 'groups'].includes(x)) && !(await confirm({ title: which.length > 1 ? t('checks.runAllLeakTests') : t('checks.runThisLeakTest'), body: t('checks.itInterruptsTheVpnFor'), confirmLabel: t('checks.run') }))) return;
    await act(async () => { await api('test', { which }); await refresh(); });
  };
  const newest = data?.leaks[0], latest = !now.running && newest && !newest.ok && Math.abs(newest.t - now.at) < 5000 ? newest : null; // the history's entry for the results shown here
  const possible = TESTS().map((x) => x.id).filter((x) => !why(x));
  return (
    <Stack>
      <Card withBorder>
        <Group justify="space-between" mb="xs"><Title order={5}>{t('checks.runATest')}</Title><Button loading={now.running} disabled={!possible.length} onClick={() => void run(possible)}>{t('checks.runAll')}</Button></Group>
        <SimpleGrid cols={{ base: 1, xs: 2, lg: 3 }}>
          {TESTS().map((x) => <Stack key={x.id} gap={4} align="flex-start"><Button variant="light" disabled={!!why(x.id)} title={why(x.id) || undefined} onClick={() => void run([x.id])}>{x.label}</Button><Text size="xs" c="dimmed">{x.text}{!now.running && why(x.id) && ` ${why(x.id)}.`}</Text></Stack>)}
        </SimpleGrid>
        {now.running && <Group gap="xs" mt="md" role="status"><Loader size="xs" /><Text size="sm">{t('checks.running', { step: say(now.step) })}</Text></Group>}
      </Card>
      <Watch />
      {now.list.length > 0 && <Card withBorder><Group justify="space-between" mb="xs"><Title order={5}>{now.running ? t('checks.resultsSoFar') : t('checks.resultsFrom', { at: time(now.at) })}</Title>{latest && <Group gap="xs">{latest.dismissed && <Verdict r={latest} />}<Judge kind="leaks" r={latest} /></Group>}</Group><Stack><Results list={now.list} /></Stack></Card>}
      <Text size="sm" c="dimmed">{[s.settings.leakEvery ? t('checks.runsByItselfEveryHours', { leakEvery: s.settings.leakEvery }) : t('checks.automaticLeakChecksAreOff'), t('checks.theLatest100ResultsAre')].join(' ')}</Text>
      <DataTable rows={data?.leaks ?? []} loading={isLoading} id={(r) => String(r.t)} name={(r) => dateTime(r.t)} pageSize={25} sort={{ columnAccessor: 't', direction: 'desc' }} openLabel={t('common.open')} onOpen={(r) => editor.open('leak', String(r.t))} empty={t('checks.noLeakTestsYetRun')}
        columns={[
          { key: 't', title: t('checks.when'), card: 'title', value: (r) => r.t, render: (r) => dateTime(r.t) },
          { key: 'ok', title: t('checks.result'), card: 'badge', filter: 'select', value: verdict, render: (r) => <Verdict r={r} /> },
          { key: 'vpn', title: 'VPN', card: 'line', filter: 'select', value: (r) => r.vpn || t('common.none') },
          { key: 'by', title: t('checks.startedBy'), card: 'line', filter: 'select', value: (r) => (r.auto ? t('checks.schedule') : t('checks.you')) },
          { key: 'tests', title: t('checks.tests'), value: (r) => r.list.length },
        ]} />
    </Stack>
  );
}

/** Why no speed test can start now, or nothing. */
export const noSpeedTest = (s: Status) => (s.speed.running ? t('checks.aSpeedTestIsRunning') : s.ping.running ? t('reach.aPingOrLookupIsRunning') : s.state !== 'connected' ? t('checks.connectAVpnFirst') : s.tests.running ? t('checks.waitForTheLeakTest') : '');
export function Speeds() {
  const s = useStatus(), sp = s.speed, { data, isLoading } = useHistory(), editor = useEditor();
  const why = noSpeedTest(s), main = s.settings.speed.source, [vpn, setVpn] = useState(''), [source, setSource] = useState('');
  const from = sp.sources.find((x) => x.id === source), one = s.profiles.find((p) => p.id === vpn);
  return (
    <Stack>
      {sp.pending && <Alert color="yellow" title={t('common.theVpnInUseIs')}>{t('common.itMaySwitchToAfter', { name: sp.pending.name, at: time(sp.pending.at) })}</Alert>}
      <Card withBorder>
        <Title order={5}>{t('checks.runATest')}</Title>
        <Text size="sm" c="dimmed">{from ? `${loads(from, one?.name)} ${t('checks.itOnlyCountsFor')}` : t('checks.eachVpnWithItsOwn')}</Text>
        <Group align="flex-end" mt="xs">
          <Select label="VPN" allowDeselect={false} w={{ base: '100%', xs: 220 }} data={[{ value: '', label: t('checks.allThatAreSwitchedOn') }, ...s.profiles.map((p) => ({ value: p.id, label: p.name }))]} value={one ? vpn : ''} onChange={(v) => setVpn(v ?? '')} />
          <Select label={t('checks.provider')} allowDeselect={false} w={{ base: '100%', xs: 280 }} data={[{ value: '', label: t('checks.linkedToTheVpn') }, ...sp.sources.map((x) => ({ value: x.id, label: x.id === main ? t('checks.main', { name: x.name }) : x.name }))]} value={from?.id ?? ''} onChange={(v) => setSource(v ?? '')} />
          <Button loading={!!sp.running} disabled={!!why} title={why || undefined} onClick={() => void act(async () => { await api('speedNow', { ...(one ? { id: one.id } : {}), ...(from ? { source: from.id } : {}) }); await refresh(); })}>{one ? t('common.testSpeed') : t('checks.testSpeeds')}</Button>
        </Group>
        <Text size="sm" c="dimmed" mt="xs" role="status">{sp.running ? t('checks.testing', { running: sp.running }) : why ? `${why}.` : sp.next ? t('checks.theNextTestRunsBy', { next: time(sp.next) }) : t('checks.automaticSpeedTestsAreOff')}</Text>
      </Card>
      <DataTable rows={data?.speeds ?? []} loading={isLoading} id={(r: Speed) => `${r.t}-${r.id}`} pageSize={25} sort={{ columnAccessor: 't', direction: 'desc' }} empty={t('checks.noSpeedTestsYet')}
        actions={[{ label: t('checks.viewLog'), hidden: (r) => !r.log, onClick: (r) => editor.open('testLog', `speeds ${r.t}`) }]}
        columns={[
          { key: 'name', title: 'VPN', card: 'title', filter: 'select', value: (r) => r.name },
          { key: 'mbps', title: t('common.speed'), card: 'badge', value: (r) => r.mbps ?? -1, render: (r) => (r.error ? <Badge variant="light" color="red" tt="none">{t('common.failed')}</Badge> : t('common.mbps', { mbps: r.mbps })) },
          { key: 'via', title: t('checks.provider'), card: 'line', filter: 'select', value: (r) => r.via ?? 'Cloudflare' },
          { key: 'ms', title: t('checks.delay'), card: 'line', value: (r) => r.ms ?? -1, render: (r) => (r.error || !r.ms ? t('common.none') : t('checks.ms', { ms: r.ms })) },
          { key: 't', title: t('checks.when'), card: 'line', value: (r) => r.t, render: (r) => dateTime(r.t) },
          { key: 'error', title: t('checks.note'), card: 'line', value: (r) => say(r.error ?? ''), render: (r) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{(r.log ? say(r.error ?? '').split(/\s?: /)[0] : say(r.error ?? '')) || (r.auto ? t('checks.bySchedule') : t('checks.byYou'))}</Text> },
        ]} />
    </Stack>
  );
}

const ZONES: string[] = [...new Set([...(Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone'), Intl.DateTimeFormat().resolvedOptions().timeZone])];
export function Schedule() {
  const s = useStatus().settings;
  const f = useForm<{ leakEvery: Num; leakWatch: Num; timezone: string; mode: string; at: string; every: Num; pingEvery: Num; pingOthers: Num }>({ leakEvery: s.leakEvery, leakWatch: s.leakWatch, timezone: s.timezone, mode: s.speed.mode, at: s.speed.at, every: s.speed.every, pingEvery: s.ping.every, pingOthers: s.ping.others }, {
    leakEvery: (d) => between(d.leakEvery, 0, 168, t('checks.hoursBetweenLeakChecks')), leakWatch: (d) => between(d.leakWatch, 0, 60, t('checks.minutesBetweenLooks')), every: (d) => between(d.every, 1, 168, t('checks.hoursBetweenSpeedTests')), pingEvery: (d) => between(d.pingEvery, 0, 1440, t('reach.minutesBetweenPings')), pingOthers: (d) => between(d.pingOthers, 0, 168, t('reach.hoursBetweenPingsOfTheOthers')),
  });
  useUnsaved(f.dirty);
  const num = (k: 'leakEvery' | 'leakWatch' | 'every' | 'pingEvery' | 'pingOthers') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('checks.whatTheGatewayTestsBy')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="leakEvery"><NumberInput {...info(t('checks.leakCheckEvery'), t('about.leakEvery'))} suffix={t('common.hours')} min={0} max={168} {...num('leakEvery')} /></Option>
          <Option id="leakWatch"><NumberInput {...info(t('checks.leakWatchEvery'), t('about.leakWatch'))} suffix={t('common.minutes')} min={0} max={60} {...num('leakWatch')} /></Option>
          <Option id="speedMode"><Select {...info(t('common.speedTests'), t('about.speedEvery'))} allowDeselect={false} data={[{ value: 'daily', label: t('checks.onceADay') }, { value: 'hours', label: t('checks.everyFewHours') }, { value: 'off', label: t('checks.onlyWhenIStartOne') }]} value={f.d.mode} onChange={(v) => f.set({ mode: v ?? 'daily' })} /></Option>
          {f.d.mode === 'daily' && <AtTime value={f.d.at} error={f.errors.at} onChange={(at) => f.set({ at })} />}
          {f.d.mode === 'hours' && <NumberInput label={t('checks.speedTestEvery')} suffix={t('common.hours')} min={1} max={168} {...num('every')} />}
          <Option id="pingEvery"><NumberInput {...info(t('reach.pingConnectedEvery'), t('about.pingEvery'))} suffix={t('common.minutes')} min={0} max={1440} {...num('pingEvery')} /></Option>
          <Option id="pingOthers"><NumberInput {...info(t('reach.pingTheOthersEvery'), t('about.pingOthers'))} suffix={t('common.hours')} min={0} max={168} {...num('pingOthers')} /></Option>
          <Option id="timezone"><Select {...info(t('checks.timeZone'), t('about.timezone'))} searchable clearable placeholder={t('checks.theContainersOwn')} data={ZONES} value={f.d.timezone || null} error={f.errors.timezone} onChange={(v) => f.set({ timezone: v ?? '' })} /></Option>
        </SimpleGrid>
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings((): Partial<Settings> => ({ leakEvery: Number(d.leakEvery), leakWatch: Number(d.leakWatch), timezone: d.timezone, speed: { ...s.speed, mode: d.mode, at: d.at, every: Number(d.every) }, ping: { every: Number(d.pingEvery), others: Number(d.pingOthers) } }))} />
    </Card>
  );
}
