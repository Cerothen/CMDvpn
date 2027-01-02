import { Alert, Badge, Button, Card, CopyButton, Group, List, Loader, ScrollArea, SegmentedControl, Select, Stack, Text, TextInput, Title } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, useStatus, type Activities, type Happened, type Lines, type LogLine } from '../app/api';
import { dateTime, number } from '../app/format';
import { say } from '../app/gateway';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { CopyBlock, Two } from '../kit/parts';
import { t } from '../i18n';
import { Period, usePeriod } from './Statistics';

// ---- what happened, and why
const KIND = (): Record<string, string> => ({ vpn: 'VPN', spare: t('common.hotSpare'), clients: t('nav.clients'), settings: t('nav.settings'), checks: t('nav.checks'), system: t('nav.system') });
const kindOf = (e: Happened) => KIND()[e.kind ?? 'system'] ?? '';
const Level = ({ e }: { e: Happened }) => e.level && <Badge variant="light" tt="none" color={e.level === 'error' ? 'red' : 'orange'}>{e.level === 'error' ? t('activity.fault') : t('common.problem')}</Badge>;

export function Activity() {
  const s = useStatus(), editor = useEditor(), [days] = usePeriod(), [bad, setBad] = useState('all');
  const { data, error, isLoading } = useQuery({ queryKey: ['activity', days, bad, s.events[0]?.t], queryFn: () => api<Activities>('activity', { days: Number(days), bad: bad === 'bad' }), placeholderData: keepPreviousData });
  if (error) return <Alert color="red">{error.message}</Alert>;
  return (
    <Stack>
      <Group gap="xs"><Period /><SegmentedControl size="xs" aria-label={t('activity.show')} data={[{ value: 'all', label: t('activity.everything') }, { value: 'bad', label: t('activity.onlyProblems') }]} value={bad} onChange={setBad} /></Group>
      {data?.more && <Text size="sm" c="dimmed">{t('activity.onlyTheNewest', { n: number(data.list.length) })}</Text>}
      <DataTable rows={data?.list ?? []} loading={isLoading} id={(e) => String(e.t)} name={(e) => say(e.m)} pageSize={25} sort={{ columnAccessor: 't', direction: 'desc' }} openLabel={t('common.open')} onOpen={(e) => editor.open('event', String(e.t))} empty={t('activity.nothingInThisPeriod')}
        columns={[
          { key: 'm', title: t('activity.whatHappened'), card: 'title', filter: 'text', value: (e) => [e.m, ...(e.why ?? [])].map(say).join('. '), render: (e) => <div style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}><Two sub={e.why && say(e.why[0])}>{say(e.m)}</Two></div> },
          { key: 'level', title: t('checks.result'), card: 'badge', value: (e) => (e.level === 'error' ? 2 : e.level ? 1 : 0), render: (e) => <Level e={e} /> },
          { key: 'kind', title: t('activity.about'), card: 'line', filter: 'select', value: kindOf },
          { key: 't', title: t('checks.when'), card: 'line', value: (e) => e.t, render: (e) => dateTime(e.t) },
        ]} />
    </Stack>
  );
}

const NOTE = (): Record<string, string> => ({ off: t('common.off'), full: t('activity.limitReached'), failed: t('common.failed') });
/** One entry: every reason, what there was to choose from, and the log of that moment. */
function EventWindow({ id }: EditorProps) {
  const at = Number(id), { data, error } = useQuery({ queryKey: ['event', id], queryFn: () => api<Activities>('activity', { at }) }), e = data?.list[0];
  const { data: log } = useQuery({ queryKey: ['eventLog', id], queryFn: () => api<Lines>('lines', { since: at - 60_000, until: at + 5000 }) });
  return (
    <EditorWindow title={e ? say(e.m) : t('nav.activity')}>
      {e ? (
        <Stack>
          <Group gap="xs"><Level e={e} /><Text size="sm" c="dimmed">{kindOf(e)}, {dateTime(e.t)}</Text></Group>
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{say(e.m)}</Text>
          {!!e.why?.length && <div><Title order={5} mb={4}>{t('activity.why')}</Title><List size="sm" spacing={4}>{e.why.map((x) => <List.Item key={x} style={{ overflowWrap: 'anywhere' }}>{say(x)}</List.Item>)}</List></div>}
          {!!e.list?.length && (
            <div>
              <Title order={5}>{t('activity.chosenFrom')}</Title><Text size="sm" c="dimmed" mb="xs">{t('activity.asItWasThen')}</Text>
              <DataTable rows={e.list.map((x, i) => ({ ...x, n: i + 1 }))} id={(x) => String(x.n)} columns={[
                { key: 'n', title: t('activity.place'), card: 'line', value: (x) => x.n },
                { key: 'name', title: 'VPN', card: 'title', value: (x) => x.name },
                { key: 'mbps', title: t('common.speed'), card: 'line', value: (x) => x.mbps ?? -1, render: (x) => (x.mbps ? t('common.mbps', { mbps: number(x.mbps, 1) }) : t('activity.notMeasured')) },
                { key: 'ping', title: t('groups.ping'), card: 'line', value: (x) => x.ping ?? 1e9, render: (x) => (x.ping ? t('checks.ms', { ms: number(x.ping) }) : t('activity.notMeasured')) },
                { key: 'drops', title: t('activity.drops'), card: 'line', value: (x) => x.drops ?? 0 },
                { key: 'note', title: t('checks.note'), card: 'badge', value: (x) => NOTE()[x.note ?? ''] ?? '', render: (x) => x.note && <Badge variant="light" tt="none" color={x.note === 'failed' ? 'red' : 'gray'}>{NOTE()[x.note]}</Badge> },
              ]} />
            </div>
          )}
          {!!log?.list.length && <div><Title order={5}>{t('activity.logOfThatMoment')}</Title><Text size="sm" c="dimmed" mb="xs">{t('activity.theMinuteBefore')}</Text><CopyBlock value={plain(log.list)} tall /></div>}
        </Stack>
      ) : error ? <Text size="sm">{error.message}</Text> : data ? <Text size="sm">{t('activity.noLongerKept')}</Text> : <Loader size="sm" />}
    </EditorWindow>
  );
}
registerEditor('event', EventWindow);

// ---- the application log
const SERVICE = (): Record<string, string> => ({ net: t('activity.controller'), ovpn: 'OpenVPN', socks: t('activity.proxies'), dns: 'DNS', names: t('tabs.names'), web: t('activity.webPage'), updater: t('tabs.updates') });
const stamp = (at: number) => { const d = new Date(at), two = (n: number, l = 2) => String(n).padStart(l, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
const plain = (list: LogLine[]) => list.map((l) => `${stamp(l.t)} ${l.s.padEnd(7)} ${l.l.padEnd(5)} ${l.m}`).join('\n');
const COLOR: Record<string, string | undefined> = { debug: 'dimmed', warn: 'orange', error: 'red' }, SHOWN = 300;

export function Log() {
  const s = useStatus(), [service, setService] = useState(''), [level, setLevel] = useState('info'), [typed, setTyped] = useState(''), [text] = useDebouncedValue(typed.trim(), 300), [n, setN] = useState(SHOWN), [busy, setBusy] = useState(false);
  const what = { service, level, text, days: s.settings.stats.keepLog };
  const { data, error } = useQuery({ queryKey: ['lines', what], queryFn: () => api<Lines>('lines', what), refetchInterval: 5000, placeholderData: keepPreviousData });
  const list = data?.list ?? [], rows = list.slice(-n).reverse();
  const download = async () => {
    setBusy(true);
    try {
      const all = await api<Lines>('lines', { ...what, all: true }), url = URL.createObjectURL(new Blob([`CMDvpn ${all.version}\n${plain(all.list)}\n`], { type: 'text/plain' })), a = document.createElement('a');
      a.href = url; a.download = `cmdvpn-${stamp(Date.now()).slice(0, 19).replace(/[ :]/g, '-')}.log`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally { setBusy(false); }
  };
  return (
    <Stack>
      <Text size="sm" c="dimmed">{t('activity.whatTheLogIs', { x: t('n.day', { count: s.settings.stats.keepLog }) })}</Text>
      <Group align="flex-end" gap="sm">
        <Select label={t('activity.part')} allowDeselect={false} w={{ base: '100%', xs: 190 }} data={[{ value: '', label: t('activity.allParts') }, ...Object.entries(SERVICE()).map(([value, label]) => ({ value, label }))]} value={service} onChange={(v) => setService(v ?? '')} />
        <Select label={t('activity.detail')} allowDeselect={false} w={{ base: '100%', xs: 220 }} data={[{ value: 'error', label: t('activity.onlyFaults') }, { value: 'warn', label: t('activity.faultsAndProblems') }, { value: 'info', label: t('activity.normal') }, { value: 'debug', label: t('activity.withCommands') }]} value={level} onChange={(v) => setLevel(v ?? 'info')} />
        <TextInput label={t('activity.contains')} w={{ base: '100%', xs: 220 }} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
        <CopyButton value={plain(list)}>{({ copied, copy }) => <Button variant="default" disabled={!list.length} onClick={copy}>{copied ? t('parts.copied') : t('parts.copy2')}</Button>}</CopyButton>
        <Button variant="default" disabled={!list.length} loading={busy} onClick={() => void download()}>{t('providers.download')}</Button>
      </Group>
      {error && <Alert color="red">{error.message}</Alert>}
      <Card withBorder p={0}>
        {!data ? <Group p="md"><Loader size="sm" /></Group> : !list.length ? <Text size="sm" c="dimmed" p="md">{t('activity.noLines')}</Text> : (
          <ScrollArea h="62vh" type="auto" p="sm" viewportProps={{ tabIndex: 0, 'aria-label': t('tabs.log'), role: 'region' }}>
            {rows.map((l, i) => <Text key={`${l.t}-${rows.length - i}`} size="xs" ff="monospace" c={COLOR[l.l]} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><Text span inherit c="dimmed">{stamp(l.t).slice(5)} {l.s}</Text> {l.m}</Text>)}
            {list.length > n && <Button mt="xs" size="compact-sm" variant="subtle" onClick={() => setN(n + 1000)}>{t('activity.showOlder')}</Button>}
          </ScrollArea>
        )}
      </Card>
      {data?.more && <Text size="sm" c="dimmed">{t('activity.onlyTheNewestLines', { n: number(list.length) })}</Text>}
    </Stack>
  );
}
