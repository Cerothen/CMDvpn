import { Badge, Button, Card, Group, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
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
  const s = useStatus(), why = noPing(s), none = t('common.none');
  return (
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
  );
}

function verdict(r: Lookup) {
  if (r.status === 'NXDOMAIN') return t('reach.thisNameDoesntExist');
  if (r.status !== 'NOERROR') return t('reach.theServerAnsweredWithAnError', { status: r.status });
  return r.answers.length ? '' : t('reach.noRecordsOfThisType');
}
/** One card for both. The star marks what only counts for the button that has it too. */
function Ask() {
  const s = useStatus(), [vpn, setVpn] = useState(''), [got, setGot] = useState<Lookup | null>(null), [pinged, setPinged] = useState<Pinged | null>(null), [doing, setDoing] = useState('');
  const f = useForm({ name: '', type: 'A', server: '' }), one = s.profiles.find((p) => p.id === vpn), id = one ? { id: one.id } : {}, named = !!f.d.name.trim();
  const off = noPing(s), noPings = f.saving ? '' : off, noLook = s.state !== 'connected' ? t('checks.connectAVpnFirst') : s.tests.running ? t('checks.waitForTheLeakTest') : named ? '' : t('reach.enterANameToLookUp');
  const run = (what: string, go: (d: typeof f.d) => Promise<void>) => void f.save(async (d) => { setGot(null); setPinged(null); setDoing(what); try { await go(d); } finally { setDoing(''); } });
  const look = () => run('look', async (d) => setGot(await api<Lookup>('lookup', { ...d, ...id })));
  const ping = () => run('ping', async (d) => { setPinged(await api<Pinged>('pingTo', { name: d.name, ...id })); await refresh(); });
  const to = pinged && (pinged.name && pinged.name !== pinged.ip ? `${pinged.name} (${pinged.ip})` : pinged.name || pinged.ip || t('reach.theVpnServer'));
  return (
    <Card withBorder component="form" onSubmit={(e) => { e.preventDefault(); if (!f.saving && !noLook) look(); }}>
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
        <TextInput {...info(t('reach.nameOrAddress'), t('about.pingHost'))} placeholder="example.com" autoComplete="off" spellCheck={false} {...f.text('name')} />
        <Select label={t('reach.throughVpn')} allowDeselect={false} searchable data={[{ value: '', label: t('reach.theOneInUse') }, ...s.profiles.map((p) => ({ value: p.id, label: p.name }))]} value={one ? vpn : ''} onChange={(v) => setVpn(v ?? '')} />
        <Select label={`${t('common.type')}*`} allowDeselect={false} data={TYPES} value={f.d.type} error={f.errors.type} onChange={(v) => f.set({ type: v ?? 'A' })} />
        <TextInput {...info(`${t('common.dnsServer')}*`, t('about.lookupServer'))} placeholder={t('reach.theVpnsOwn')} autoComplete="off" {...f.text('server')} />
      </SimpleGrid>
      <Group mt="sm" gap="sm">
        <Button type="submit" variant="light" loading={doing === 'look'} disabled={f.saving || !!noLook} title={noLook || undefined}>{`${t('reach.lookUp')}*`}</Button>
        <Button variant="light" loading={doing === 'ping'} disabled={f.saving || !!noPings} title={noPings || undefined} onClick={ping}>{t('reach.ping')}</Button>
        <Button variant="light" loading={!!s.ping.running && !doing} disabled={f.saving || !!off} title={noPings || undefined} onClick={() => void pingNow()}>{t('reach.pingAll')}</Button>
        <Text size="sm" c="dimmed" role="status">{f.saving ? (one && !one.current ? t('reach.connectingToTheVpn', { name: one.name }) : '') : s.ping.running ? t('checks.testing', { running: s.ping.running }) : off ? `${off}.` : ''}</Text>
      </Group>
      {pinged && <Text size="sm" mt="md" style={{ overflowWrap: 'anywhere' }}>{typeof pinged.ms === 'number' ? t('reach.pingedIn', { to, vpn: pinged.vpn, ms: number(pinged.ms), jitter: number(pinged.jitter ?? 0), loss: number(pinged.loss) }) : t('reach.pingedNothing', { to, vpn: pinged.vpn })}</Text>}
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
export const Reach = () => <Stack><Ask /><Pings /></Stack>;
