import { Badge, Button, Card, Group, NativeSelect, PasswordInput, SimpleGrid, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { AccessFields, accessText, LONGER } from './Access';
import { api, ApiError, refresh, useStatus, type Client, type Login, type Unknown, type Way } from '../app/api';
import { ago, agoMid, size } from '../app/format';
import { useConnect } from '../app/Connect';
import { useShowLogin } from '../app/ProxyLogin';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, Cancelled, saved, useForm } from '../kit/form';
import { info } from '../help/help';
import { Copy, Line, Two } from '../kit/parts';
import { Path, ViaPick, viaError, viaText } from './Groups';
import { PlaceFields, placeOf, placeText, toPlace, vlanOk } from './Isolation';
import { limitError, LimitFields, QuotaBar, toDraft, toLimit } from './Limits';
import { dnsError, DnsPick, dnsText, fromDns, toDns } from './Lookups';
import { saveSettings } from './Settings';
import { WayFields } from './Ways';
import { t } from '../i18n';
import { Option } from '../kit/Option';
import { usesOf } from '../app/items';
import { UsedBy } from '../kit/Links';

const IP = /^(\d{1,3}\.){3}\d{1,3}$/, MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

/** The gateway answers 409 when a change would lock out the device you are using. */
function useGuarded() {
  const confirm = useConfirm();
  return async <T,>(name: string, body: object): Promise<T> => {
    try { return await api<T>(name, body); } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 409) throw e;
      if (!(await confirm({ title: t('clients.lockOutTheDeviceYou'), body: t('clients.toUndoIt', { error: e.message }), confirmLabel: t('clients.continue'), danger: true }))) throw new Cancelled();
      return api<T>(name, { ...body, confirmSelf: true });
    }
  };
}
function useRemove() {
  const confirm = useConfirm(), s = useStatus();
  return async (gone: Client[]) => {
    const ports = s.forwards.filter((f) => gone.some((c) => c.id === f.client)).map((f) => t('clients.forwardedPort', { port: f.port, x: f.proto.toUpperCase() }));
    const ok = await confirm({ title: gone.length === 1 ? t('clients.deleteTheClient', { name: gone[0].name }) : t('clients.deleteClients', { n: gone.length }), body: gone.length === 1 ? t('clients.itLosesAccessAtOnce') : t('clients.theyLoseAccessAtOnce', { x: gone.map((c) => c.name).join(', ') }), list: ports, listTitle: t('clients.theseAreDeletedToo'), confirmLabel: t('common.delete'), danger: true });
    return ok && act(async () => { try { for (const c of gone) await api('removeClient', { id: c.id }); } finally { await refresh(); } }, t('common.deleted'));
  };
}

function matchText(ip: string, mac: string) {
  if (ip && mac) return t('clients.matchedOnlyWhenTheIp');
  if (ip) return t('clients.matchedByIpAddressThe');
  if (mac) return t('clients.matchedByMacAddressWhatever');
  return t('clients.withBothLeftBlankThis');
}

function ClientEditor({ id, onClose, onSaved }: EditorProps) {
  const s = useStatus(), old = s.clients.find((c) => c.id === id), guarded = useGuarded(), show = useShowLogin(), connect = useConnect(), confirm = useConfirm(), remove = useRemove();
  const main = s.ports.find((p) => p.main)?.name;
  const f = useForm({ name: old?.name ?? '', ip: old?.ip ?? '', mac: old?.mac ?? '', user: old?.user ?? '', pass: '', names: old?.names ?? true, ways: old?.ways ?? (['gateway', 'socks', 'http'] as Way[]), until: old?.until ?? 0, hours: old?.hours ?? [], limit: toDraft(old?.limit), via: old?.via ?? '', dns: fromDns(old?.dns ?? ''), block: old?.block ?? true, ...placeOf(old) }, {
    vlan: (d) => (!d.port || (d.vlan === '' ? d.port !== main : vlanOk(d.vlan)) ? '' : t('isolated.enterAVlan')),
    dns: (d) => dnsError(d.dns),
    via: (d) => viaError(d.via),
    limit: (d) => limitError(d.limit),
    ways: (d) => (d.ways.length ? '' : t('ways.chooseAtLeastOne')),
    name: (d) => (d.name.trim() ? '' : t('clients.giveTheClientAName')),
    ip: (d) => (!d.ip.trim() || IP.test(d.ip.trim()) ? '' : t('clients.enterAnIpAddressSuch')),
    mac: (d) => (!d.mac.trim() || MAC.test(d.mac.trim()) ? '' : t('clients.enterAMacAddressSuch')),
    pass: (d) => (!d.pass || d.pass.length >= 8 ? '' : t('clients.useAtLeast8Characters')),
    until: (d) => (!d.until || d.until === old?.until || d.until > Date.now() ? '' : t('clients.chooseATimeInThe')),
    hours: (d) => (d.hours.some((h) => !h.days.length) ? t('clients.chooseAtLeastOneDay') : d.hours.some((h) => !h.from || !h.to) ? t('clients.enterBothTimesForEach') : ''),
  });
  const newWay = !!old?.ways.includes('wireguard'); // a code may have been made from here, while other changes were waiting
  const save = async () => {
    let made: { id: string; login: Login } | undefined;
    if (!(await f.save(async (d) => { const r = await guarded<{ id: string; login: Login }>(old ? 'editClient' : 'addClient', { ...d, ways: newWay && !f.base.ways.includes('wireguard') && !d.ways.includes('wireguard') ? [...d.ways, 'wireguard'] : d.ways, ...toPlace(d), ...(d.port ? { ip: '', mac: '', ways: undefined } : old?.port && d.ip === old.ip ? { ip: '' } : {}), limit: toLimit(d.limit), dns: toDns(d.dns), ...(old ? { id } : {}) }); if (!old) made = r; await refresh(); }))) return;
    saved(); if (made) onSaved?.(made.id); onClose(); if (made) connect(made);
  };
  const renew = async () => {
    if (!(await confirm({ title: t('clients.makeANewProxyPassword', { name: old!.name }), body: t('clients.theOldOneStopsWorking'), confirmLabel: t('clients.makeNewPassword') }))) return;
    await act(async () => show((await api<{ login: Login }>('clientPassword', { id })).login));
  };
  if (id && !old) return <EditorWindow title={t('clients.clientNotFound')}><Text size="sm">{t('common.thisClientHasBeenDeleted')}</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : t('clients.newClient'))} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Group gap="xs"><Button variant="light" color="red" onClick={async () => { if (await remove([old])) onClose(); }}>{t('common.delete')}</Button><Button variant="light" onClick={() => connect({ id: old.id })}>{t('clients.howToConnect')}</Button></Group>}>
      <Stack gap="sm">
        <TextInput label={t('common.name')} maxLength={60} data-autofocus {...f.text('name')} />
        <PlaceFields d={f.d} old={old} set={f.set} errors={f.errors} />
        {!f.d.port && <><Text size="sm">{t('clients.enterAnIpAddressOr')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="ip"><TextInput {...info(t('common.ipAddress'), t('about.clientIp'))} placeholder="192.168.1.50" {...f.text('ip')} /></Option>
          <Option id="mac"><TextInput {...info(t('clients.macAddress'), t('about.clientMac'))} placeholder="aa:bb:cc:dd:ee:ff" {...f.text('mac')} /></Option>
        </SimpleGrid>
        <Text size="xs" c="dimmed">{matchText(f.d.ip.trim(), f.d.mac.trim())}</Text></>}
        {!f.d.port && <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="proxyUser"><TextInput {...info(t('clients.proxyUsername'), t('about.proxyUser'))} autoComplete="off" placeholder={old ? undefined : t('clients.madeForYou')} {...f.text('user')} /></Option>
          <Option id="proxyPass">{old ? <><Text size="sm" fw={500} mb={4}>{t('clients.proxyPassword')}</Text><Button variant="light" onClick={() => void renew()}>{t('clients.makeNewPassword')}</Button></>
            : <PasswordInput label={t('clients.proxyPassword')} autoComplete="new-password" placeholder={t('clients.madeForYou')} {...f.text('pass')} />}</Option>
        </SimpleGrid>}
        <ViaPick value={f.d.via} error={f.errors.via} onChange={(via) => f.set({ via })} />
        <Option id="clientDns"><Stack gap="sm"><DnsPick client value={f.d.dns} error={f.errors.dns} onChange={(dns) => f.set({ dns })} /><Switch label={t('lookups.blocklistsCount')} description={s.dns.block.on ? undefined : t('lookups.noBlocklistsYet')} checked={f.d.block} onChange={(e) => f.set({ block: e.currentTarget.checked })} /></Stack></Option>
        {!f.d.port && <WayFields ways={f.d.ways} set={(ways) => f.set({ ways })} error={f.errors.ways} known={!!(f.d.ip.trim() || f.d.mac.trim())} wg={old?.wg} />}
        <AccessFields until={f.d.until} hours={f.d.hours} set={f.set} errors={f.errors} zone={s.settings.timezone} />
        <LimitFields kind="client" id={id} name={old?.name ?? ''} limit={old?.limit} quota={old?.quota} draft={f.d.limit} set={(limit) => f.set({ limit })} error={f.errors.limit} />
        <Option id="names"><Switch label={t('clients.countTheHostnamesItLooks')} description={!s.settings.stats.names ? t('clients.countingIsOffForEvery') : old?.names && !f.d.names ? t('clients.savingDeletesTheOnesAlready') : undefined} checked={f.d.names} onChange={(e) => f.set({ names: e.currentTarget.checked })} /></Option>
      </Stack>
    </EditorWindow>
  );
}
registerEditor('client', ClientEditor);

function Waiting({ u }: { u: Unknown }) {
  const [name, setName] = useState(''), [long, setLong] = useState('0'), [busy, setBusy] = useState(false), guarded = useGuarded(), connect = useConnect();
  const approve = async () => {
    setBusy(true);
    let no = false;
    await act(async () => { try { const r = await guarded<{ id: string; login: Login }>('approve', { ip: u.ip, name: name.trim(), until: Number(long) ? Date.now() + Number(long) : 0 }); await refresh(); connect({ ...r, already: true }); } catch (e) { if (e instanceof Cancelled) no = true; else throw e; } });
    if (no) setName(name);
    setBusy(false);
  };
  return (
    <Group justify="space-between" gap="xs">
      <Text size="sm">{[u.ip, u.mac || t('clients.behindTheRouter'), t('clients.lastTried', { last: agoMid(u.last) })].join(' · ')}</Text>
      {u.self && <Text size="sm" c="dimmed">{t('clients.thisPageWasOpenedFrom')}</Text>}
      {u.clash ? <Text size="sm" c="dimmed">{t('clients.usesTheIpAddressOf', { clash: u.clash })}</Text> : (
        <Group gap="xs"><TextInput size="xs" aria-label={t('clients.nameFor', { ip: u.ip })} placeholder={t('clients.nameSuchAsTv')} maxLength={60} value={name} onChange={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') void approve(); }} /><NativeSelect size="xs" aria-label={t('clients.howLongGetsAccess', { ip: u.ip })} data={[{ value: '0', label: t('common.noEnd') }, ...LONGER().map(([ms, label]) => ({ value: String(ms), label: t('clients.for', { label }) }))]} value={long} onChange={(e) => setLong(e.currentTarget.value)} /><Button size="compact-sm" loading={busy} onClick={() => void approve()}>{t('clients.approve')}</Button></Group>
      )}
    </Group>
  );
}
/** Devices that tried to use the gateway and aren't clients. Shown only while there are any. */
export function UnknownDevices() {
  const { unknown, settings } = useStatus();
  if (!unknown.length) return null;
  return (
    <Card withBorder>
      <Title order={5}>{t('clients.waitingForApproval')}</Title>
      <Text size="sm" c="dimmed" mb="xs">{[t('clients.theseDevicesTriedToUse'), settings.autoApprove ? t('clients.theyCouldNotBeApproved') : t('clients.ignoreAnyYouDontKnow')].join(' ')}</Text>
      <Stack gap="xs">{unknown.map((u) => <Waiting key={u.ip} u={u} />)}</Stack>
    </Card>
  );
}

/** Off unless someone chooses otherwise: with it, anything on the local networks can use the VPN. */
function AutoApprove() {
  const s = useStatus(), confirm = useConfirm();
  const turn = async (on: boolean) => {
    if (on && !(await confirm({ title: t('clients.approveNewDevicesAutomatically'), body: t('clients.anyDeviceOnYourLocal'), confirmLabel: t('common.switchOn') }))) return;
    await act(() => saveSettings(() => ({ autoApprove: on })));
  };
  return <Option id="autoApprove"><Switch label={t('clients.approveNewDevicesAutomatically2')} checked={s.settings.autoApprove} onChange={(e) => void turn(e.currentTarget.checked)} /></Option>;
}

/** What to call a client without an IP or MAC address. */
const without = (c: Client) => (c.wg && c.ways.includes('wireguard') ? 'WireGuard' : t('clients.proxyOnly'));
export function Clients() {
  const s = useStatus(), editor = useEditor(), connect = useConnect(), remove = useRemove(), confirm = useConfirm();
  const turn = async (list: Client[], on: boolean) => {
    const over = on ? list.filter((c) => c.access.why === 'ended' || (c.until && c.until <= Date.now())) : [];
    if (over.length && !(await confirm({ title: over.length === 1 ? t('clients.giveAccessAgain', { name: over[0].name }) : t('clients.giveClientsAccessAgain', { n: over.length }), body: t('clients.temporaryAccessHasEndedFor', { x: over.map((c) => c.name).join(', ') }), confirmLabel: t('common.switchOn') }))) return;
    await act(async () => { try { for (const c of list) await api('enableClient', { id: c.id, on }); } finally { await refresh(); } });
  };
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">{t('clients.onlyTheseCanUseThe')}</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('client', null)}>{t('clients.newClient')}</Button></Group>
      <AutoApprove />
      <UnknownDevices />
      <DataTable rows={s.clients} id={(c) => c.id} name={(c) => c.name} onOpen={(c) => editor.open('client', c.id)} onBulkDelete={(c) => void remove(c)} empty={t('clients.noClientsYetAddOne')}
        bulk={[{ label: t('common.switchOn'), onClick: (c) => void turn(c, true) }, { label: t('clients.switchOff'), onClick: (c) => void turn(c, false) }, { label: t('groups.chooseVpns'), onClick: (c) => editor.open('clientbulk', c.map((x) => x.id).join()) }]}
        actions={[{ label: t('clients.howToConnect'), onClick: (c) => connect({ id: c.id }) }, { label: t('common.statistics'), onClick: (c) => editor.open('clientstats', c.id) }, { label: t('common.delete'), color: 'red', onClick: (c) => void remove([c]) }]}
        columns={[
          { key: 'name', title: t('common.name'), card: 'title', filter: 'text', value: (c) => c.name, render: (c) => <Two sub={[accessText(c), !c.ip && c.at.length ? t('clients.nowAt', { x: c.at.join(', ') }) : '', c.dns && `${t('tabs.dns')}: ${dnsText(c.dns)}`, s.dns.block.on && !c.block && t('lookups.withoutBlocklists')].filter(Boolean).join(' · ')}>{c.name}</Two> },
          { key: 'on', title: t('clients.access'), card: 'badge', filter: 'select', value: (c) => ({ '': t('common.on'), off: t('common.off'), ended: t('common.ended'), hours: t('common.outsideItsHours'), data: t('common.dataLimitReached') })[c.access.why], render: (c) => <span onClick={(e) => e.stopPropagation()}><Switch checked={c.enabled && c.access.why !== 'ended'} aria-label={t('clients.allow', { name: c.name })} onChange={(e) => void turn([c], e.currentTarget.checked)} /></span> },
          { key: 'vpn', title: t('groups.vpns'), card: 'line', filter: 'select', value: (c) => viaText(s, c.via), render: (c) => <Path s={s} c={c} /> },
          { key: 'match', title: t('clients.knownBy'), card: 'line', filter: 'text', value: (c) => [c.ip, c.mac, c.port && placeText(c)].filter(Boolean).join(' ') || without(c), render: (c) => (c.ip || c.mac ? <Two sub={c.port ? <Text inherit component="span" c={c.fault ? 'orange' : undefined}>{c.fault ? t('isolated.notWorking') : placeText(c)}</Text> : c.ip && c.mac}>{c.ip || c.mac}</Two> : <Badge variant="light" color="gray" size="sm" tt="none">{without(c)}</Badge>) },
          { key: 'user', title: t('clients.proxyUsername'), value: (c) => c.user, render: (c) => <Two sub={c.open ? t('clients.open', { open: c.open }) : undefined}>{c.user}</Two> },
          { key: 'ports', title: t('kind.port.many'), card: 'line', value: (c) => usesOf(s, 'client', c.id).length, render: (c) => <UsedBy uses={usesOf(s, 'client', c.id)} /> },
          { key: 'last', title: t('common.lastActive'), card: 'line', value: (c) => c.last, render: (c) => ago(c.last) },
          { key: 'data', title: t('clients.traffic'), card: 'line', value: (c) => c.up + c.down, render: (c) => <div style={{ whiteSpace: 'nowrap' }}><Two sub={t('common.up', { up: size(c.up) })}>{t('common.down', { down: size(c.down) })}</Two><QuotaBar limit={c.limit} quota={c.quota} /></div> },
        ]} />
      <Card withBorder>
        <Title order={5}>{t('common.connectADevice')}</Title>
        <Text size="sm" c="dimmed" mb="xs">{t('clients.forEverythingThroughTheVpn')}</Text>
        <Stack gap={6} maw={480}>
          <Line label={t('common.gateway')}>{s.lan ? <Copy value={s.lan.ip} label={t('common.theGatewayAddress')} /> : t('common.notKnownYet')}</Line>
          <Line label={t('common.dnsServer')}>{s.lan ? <Copy value={s.lan.ip} label={t('common.theDnsAddress')} /> : t('common.notKnownYet')}</Line>
          <Line label={t('common.socks5Proxy')}>{s.lan && s.settings.socks.enabled ? <Copy value={`${s.lan.ip}:${s.settings.socks.port}`} label={t('common.theProxyAddress')} /> : t('common.off')}</Line>
          <Line label={t('common.httpProxy')}>{s.lan && s.settings.http.enabled ? <Copy value={`${s.lan.ip}:${s.settings.http.port}`} label={t('common.theProxyAddress')} /> : t('common.off')}</Line>
        </Stack>
        <Button variant="light" mt="sm" style={{ alignSelf: 'flex-start' }} onClick={() => connect({})}>{t('clients.showTheSteps')}</Button>
      </Card>
    </Stack>
  );
}
