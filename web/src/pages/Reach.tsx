import { Badge, Button, Card, Group, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import { api, refresh, useStatus, type Lookup, type Pinged, type Status, type Vpn } from '../app/api';
import { ago, number } from '../app/format';
import { say } from '../app/gateway';
import { info } from '../help/help';
import { DataTable } from '../kit/DataTable';
import { act, useForm } from '../kit/form';
import { t } from '../i18n';

const TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'SRV', 'CAA', 'PTR'];
/** Why no ping test can start now, or nothing. */
export const noPing = (s: Status) => (s.ping.running ? t('reach.aPingOrLookupIsRunning') : s.speed.running ? t('checks.aSpeedTestIsRunning') : s.state !== 'connected' ? t('checks.connectAVpnFirst') : s.tests.running ? t('checks.waitForTheLeakTest') : '');
export const pingNow = (v?: Vpn) => act(async () => { await api('pingNow', v ? { id: v.id } : {}); await refresh(); });
const ms = (n: number) => t('checks.ms', { ms: number(n, n < 100 ? 1 : 0) });

function Ping({ v }: { v: Vpn }) {
  const { now, last } = v.ping;
  if (now) return <Badge variant="light" tt="none" color={now.loss >= 20 ? 'orange' : 'green'}>{ms(now.ms)}</Badge>;
  return <Badge variant="light" tt="none" color={last ? 'red' : 'gray'}>{last ? t('reach.noAnswer') : t('vpns.notTestedYet')}</Badge>;
}
function Pings() {
  const s = useStatus(), why = noPing(s), { every, others } = s.settings.ping, none = t('common.none');
  return (
    <Stack>
      <Card withBorder>
        <Group justify="space-between" mb="xs"><Title order={5}>{t('reach.ping')}</Title><Button loading={!!s.ping.running} disabled={!!why} title={why || undefined} onClick={() => void pingNow()}>{t('reach.pingAll')}</Button></Group>
        <Text size="sm" c="dimmed">{t('reach.howLongAnAnswerTakes')}</Text>
        <Text size="sm" c="dimmed" mt="xs" role="status">{s.ping.running ? t('checks.testing', { running: s.ping.running }) : why ? `${why}.` : [every ? t('reach.connectedEvery', { count: every }) : t('reach.connectedNever'), others ? t('reach.othersEvery', { count: others }) : t('reach.othersWithSpeed')].join(' ')}</Text>
      </Card>
      <Card withBorder><Title order={5} mb="xs">{t('reach.pingOne')}</Title><PingOne /></Card>
      <DataTable rows={s.profiles} id={(v) => v.id} name={(v) => v.name} pageSize={25} sort={{ columnAccessor: 'ping', direction: 'asc' }} empty={t('vpns.noVpnYetAddOne')}
        actions={[{ label: t('reach.ping'), hidden: (v) => !!why || !!v.quota?.full, onClick: (v) => void pingNow(v) }]}
        columns={[
          { key: 'name', title: 'VPN', card: 'title', filter: 'text', value: (v) => v.name },
          { key: 'ping', title: t('reach.ping'), card: 'badge', value: (v) => v.ping.now?.ms ?? (v.ping.last ? 1e6 : 1e7), render: (v) => <Ping v={v} /> },
          { key: 'last', title: t('reach.lastTime'), card: 'line', value: (v) => v.ping.last?.ms ?? 1e6, render: (v) => (typeof v.ping.last?.ms === 'number' ? ms(v.ping.last.ms) : none) },
          { key: 'jitter', title: t('reach.varies'), card: 'line', value: (v) => v.ping.last?.jitter ?? 1e6, render: (v) => (typeof v.ping.last?.jitter === 'number' ? ms(v.ping.last.jitter) : none) },
          { key: 'loss', title: t('reach.lost'), card: 'line', value: (v) => v.ping.last?.loss ?? -1, render: (v) => (v.ping.last ? `${number(v.ping.last.loss)}%` : none) },
          { key: 'to', title: t('reach.measuredTo'), card: 'line', filter: 'select', value: (v) => (v.ping.last?.to === 'server' ? t('reach.theVpnServer') : v.ping.last?.to === 'internet' ? t('reach.theInternet') : none) },
          { key: 't', title: t('checks.when'), card: 'line', value: (v) => v.ping.last?.t ?? 0, render: (v) => (v.ping.last ? ago(v.ping.last.t) : none) },
          { key: 'error', title: t('checks.note'), card: 'line', value: (v) => say(v.ping.last?.error ?? ''), render: (v) => <Text size="sm" style={{ whiteSpace: 'normal' }}>{say(v.ping.last?.error ?? '') || none}</Text> },
        ]} />
    </Stack>
  );
}

function verdict(r: Lookup) {
  if (r.status === 'NXDOMAIN') return t('reach.thisNameDoesntExist');
  if (r.status !== 'NOERROR') return t('reach.theServerAnsweredWithAnError', { status: r.status });
  return r.answers.length ? '' : t('reach.noRecordsOfThisType');
}
function ThroughVpn({ vpn, onChange }: { vpn: string; onChange: (id: string) => void }) {
  return <Select label={t('reach.throughVpn')} allowDeselect={false} searchable data={[{ value: '', label: t('reach.theOneInUse') }, ...useStatus().profiles.map((p) => ({ value: p.id, label: p.name }))]} value={vpn} onChange={(v) => onChange(v ?? '')} />;
}
function Dns() {
  const s = useStatus(), [vpn, setVpn] = useState(''), [got, setGot] = useState<Lookup | null>(null);
  const f = useForm({ name: '', type: 'A', server: '' }, { name: (d) => (d.name.trim() ? '' : t('reach.enterANameToLookUp')) });
  const one = s.profiles.find((p) => p.id === vpn), why = s.state !== 'connected' ? t('checks.connectAVpnFirst') : s.tests.running ? t('checks.waitForTheLeakTest') : '';
  const look = () => void f.save(async (d) => { setGot(null); setGot(await api<Lookup>('lookup', { ...d, ...(one ? { id: one.id } : {}) })); });
  return (
    <Card withBorder component="form" onSubmit={(e) => { e.preventDefault(); if (!why && !f.saving) look(); }}>
      <Title order={5}>{t('reach.dnsLookup')}</Title>
      <Text size="sm" c="dimmed" mb="xs">{t('reach.asksThroughTheVpnYouChoose')}</Text>
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <TextInput label={t('reach.nameOrAddress')} placeholder="example.com" autoComplete="off" spellCheck={false} {...f.text('name')} />
        <Select label={t('common.type')} allowDeselect={false} data={TYPES} value={f.d.type} error={f.errors.type} onChange={(v) => f.set({ type: v ?? 'A' })} />
        <ThroughVpn vpn={one ? vpn : ''} onChange={setVpn} />
        <TextInput {...info(t('common.dnsServer'), t('about.lookupServer'))} placeholder={t('reach.theVpnsOwn')} autoComplete="off" {...f.text('server')} />
      </SimpleGrid>
      <Group mt="sm"><Button type="submit" variant="light" loading={f.saving} disabled={!!why} title={why || undefined}>{t('reach.lookUp')}</Button><Text size="sm" c="dimmed" role="status">{f.saving && one && !one.current ? t('reach.connectingToTheVpn', { name: one.name }) : why ? `${why}.` : ''}</Text></Group>
      {got && (
        <Stack gap="xs" mt="md">
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{t('reach.answerFrom', { name: got.name, server: got.server, vpn: got.vpn, ms: number(got.ms) })}</Text>
          {verdict(got) && <Text size="sm" fw={600}>{verdict(got)}</Text>}
          {got.answers.length > 0 && <DataTable rows={got.answers.map((x, i) => ({ ...x, id: String(i) }))} id={(x) => x.id} pageSize={25} sort={{ columnAccessor: 'id', direction: 'asc' }}
            columns={[
              { key: 'value', title: t('reach.answer'), card: 'title', value: (x) => x.value, render: (x) => <Text size="sm" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{x.value}</Text> },
              { key: 'type', title: t('common.type'), card: 'badge', value: (x) => x.type },
              { key: 'name', title: t('common.name'), card: 'line', value: (x) => x.name },
              { key: 'ttl', title: t('reach.validFor'), card: 'line', value: (x) => x.ttl, render: (x) => t('reach.seconds', { count: x.ttl }) },
            ]} />}
        </Stack>
      )}
    </Card>
  );
}
function PingOne() {
  const s = useStatus(), [vpn, setVpn] = useState(''), [got, setGot] = useState<Pinged | null>(null), f = useForm({ host: '' });
  const one = s.profiles.find((p) => p.id === vpn), why = noPing(s);
  const go = () => void f.save(async (d) => { setGot(null); setGot(await api<Pinged>('pingTo', { ...d, ...(one ? { id: one.id } : {}) })); await refresh(); });
  const to = got && (got.name && got.name !== got.ip ? `${got.name} (${got.ip})` : got.name || got.ip || t('reach.theVpnServer'));
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!why && !f.saving) go(); }}>
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        <ThroughVpn vpn={one ? vpn : ''} onChange={setVpn} />
        <TextInput {...info(t('reach.pingWhat'), t('about.pingHost'))} placeholder={t('reach.theVpnServer')} autoComplete="off" spellCheck={false} {...f.text('host')} />
      </SimpleGrid>
      <Group mt="sm"><Button type="submit" variant="light" loading={f.saving} disabled={!!why && !f.saving} title={(!f.saving && why) || undefined}>{t('reach.ping')}</Button><Text size="sm" c="dimmed" role="status">{f.saving && one && !one.current ? t('reach.connectingToTheVpn', { name: one.name }) : ''}</Text></Group>
      {got && <Text size="sm" mt="sm" style={{ overflowWrap: 'anywhere' }}>{typeof got.ms === 'number' ? t('reach.pingedIn', { to, vpn: got.vpn, ms: number(got.ms), jitter: number(got.jitter ?? 0), loss: number(got.loss) }) : t('reach.pingedNothing', { to, vpn: got.vpn })}</Text>}
    </form>
  );
}
export const Reach = () => <Stack><Dns /><Pings /></Stack>;
