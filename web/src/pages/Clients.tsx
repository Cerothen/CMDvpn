import { Badge, Button, Card, Group, NativeSelect, PasswordInput, SimpleGrid, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { AccessFields, accessText, LONGER } from './Access';
import { api, ApiError, refresh, useStatus, type Client, type Login, type Unknown } from '../app/api';
import { ago, size } from '../app/format';
import { useConnect } from '../app/Connect';
import { useShowLogin } from '../app/ProxyLogin';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, Cancelled, saved, useForm } from '../kit/form';
import { Copy, info, Line, Two } from '../kit/parts';
import { about } from '../text';
import { limitError, LimitFields, QuotaBar, toDraft, toLimit } from './Limits';
import { saveSettings } from './Settings';

const IP = /^(\d{1,3}\.){3}\d{1,3}$/, MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

/** The gateway answers 409 when a change would lock out the device you are using. */
function useGuarded() {
  const confirm = useConfirm();
  return async <T,>(name: string, body: object): Promise<T> => {
    try { return await api<T>(name, body); } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 409) throw e;
      if (!(await confirm({ title: 'Lock out the device you are using?', body: `${e.message}. To undo it, run vpngw-unlock in the container.`, confirmLabel: 'Continue', danger: true }))) throw new Cancelled();
      return api<T>(name, { ...body, confirmSelf: true });
    }
  };
}
function useRemove() {
  const confirm = useConfirm(), s = useStatus();
  return async (gone: Client[]) => {
    const ports = s.forwards.filter((f) => gone.some((c) => c.id === f.client)).map((f) => `Forwarded port ${f.port} (${f.proto.toUpperCase()})`);
    const ok = await confirm({ title: gone.length === 1 ? `Delete the client "${gone[0].name}"?` : `Delete ${gone.length} clients?`, body: gone.length === 1 ? 'It loses access at once.' : `They lose access at once: ${gone.map((c) => c.name).join(', ')}.`, list: ports, listTitle: 'These are deleted too', confirmLabel: 'Delete', danger: true });
    return ok && act(async () => { try { for (const c of gone) await api('removeClient', { id: c.id }); } finally { await refresh(); } }, 'Deleted');
  };
}

function matchText(ip: string, mac: string) {
  if (ip && mac) return 'Matched only when the IP address and the MAC address are both right. The proxy login only works from this IP address.';
  if (ip) return 'Matched by IP address. The proxy login only works from this address.';
  if (mac) return 'Matched by MAC address, whatever its IP. The proxy login works from any local device.';
  return 'With both left blank, this client can only use the SOCKS5 proxy, from any local device. It can still open this page and SSH.';
}

function ClientEditor({ id, onClose }: EditorProps) {
  const s = useStatus(), old = s.clients.find((c) => c.id === id), guarded = useGuarded(), show = useShowLogin(), connect = useConnect(), confirm = useConfirm(), remove = useRemove();
  const f = useForm({ name: old?.name ?? '', ip: old?.ip ?? '', mac: old?.mac ?? '', user: old?.user ?? '', pass: '', names: old?.names ?? true, until: old?.until ?? 0, hours: old?.hours ?? [], limit: toDraft(old?.limit) }, {
    limit: (d) => limitError(d.limit),
    name: (d) => (d.name.trim() ? '' : 'Give the client a name.'),
    ip: (d) => (!d.ip.trim() || IP.test(d.ip.trim()) ? '' : 'Enter an IP address such as 192.168.1.50.'),
    mac: (d) => (!d.mac.trim() || MAC.test(d.mac.trim()) ? '' : 'Enter a MAC address such as aa:bb:cc:dd:ee:ff.'),
    pass: (d) => (!d.pass || d.pass.length >= 8 ? '' : 'Use at least 8 characters for the proxy password, or leave it blank.'),
    until: (d) => (!d.until || d.until === old?.until || d.until > Date.now() ? '' : 'Choose a time in the future for the end of its access, or leave it blank.'),
    hours: (d) => (d.hours.some((h) => !h.days.length) ? 'Choose at least one day for each line of hours.' : d.hours.some((h) => !h.from || !h.to) ? 'Enter both times for each line of hours.' : ''),
  });
  const save = async () => {
    let made: { id: string; login: Login } | undefined;
    if (!(await f.save(async (d) => { const r = await guarded<{ id: string; login: Login }>(old ? 'editClient' : 'addClient', { ...d, limit: toLimit(d.limit), ...(old ? { id } : {}) }); if (!old) made = r; await refresh(); }))) return;
    saved(); onClose(); if (made) connect(made);
  };
  const renew = async () => {
    if (!(await confirm({ title: `Make a new proxy password for "${old!.name}"?`, body: 'The old one stops working at once.', confirmLabel: 'Make new password' }))) return;
    await act(async () => show((await api<{ login: Login }>('clientPassword', { id })).login));
  };
  if (id && !old) return <EditorWindow title="Client not found"><Text size="sm">This client has been deleted.</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : 'New client')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Group gap="xs"><Button variant="light" color="red" onClick={async () => { if (await remove([old])) onClose(); }}>Delete</Button><Button variant="light" onClick={() => connect({ id: old.id })}>How to connect</Button></Group>}>
      <Stack gap="sm">
        <TextInput label="Name" maxLength={60} data-autofocus {...f.text('name')} />
        <Text size="sm">Enter an IP address or a MAC address. Only one is needed. If you enter both, the device must match both.</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput {...info('IP address', about.clientIp)} placeholder="192.168.1.50" {...f.text('ip')} />
          <TextInput {...info('MAC address', about.clientMac)} placeholder="aa:bb:cc:dd:ee:ff" {...f.text('mac')} />
        </SimpleGrid>
        <Text size="xs" c="dimmed">{matchText(f.d.ip.trim(), f.d.mac.trim())}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput {...info('Proxy username', about.proxyUser)} autoComplete="off" placeholder={old ? undefined : 'Made for you'} {...f.text('user')} />
          {old ? <div><Text size="sm" fw={500}>Proxy password</Text><Button variant="light" onClick={() => void renew()}>Make new password</Button></div>
            : <PasswordInput label="Proxy password" autoComplete="new-password" placeholder="Made for you" {...f.text('pass')} />}
        </SimpleGrid>
        <AccessFields until={f.d.until} hours={f.d.hours} set={f.set} errors={f.errors} zone={s.settings.timezone} />
        <LimitFields kind="client" id={id} name={old?.name ?? ''} limit={old?.limit} quota={old?.quota} draft={f.d.limit} set={(limit) => f.set({ limit })} error={f.errors.limit} />
        <Switch label="Count the hostnames it looks up" description={!s.settings.stats.names ? 'Counting is off for every client, under Settings, Statistics.' : old?.names && !f.d.names ? 'Saving deletes the ones already counted for this client.' : undefined} checked={f.d.names} onChange={(e) => f.set({ names: e.currentTarget.checked })} />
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
      <Text size="sm">{[u.ip, u.mac || 'behind the router', `last tried ${ago(u.last).toLowerCase()}`].join(' · ')}</Text>
      {u.self && <Text size="sm" c="dimmed">This page was opened from this device. As a client it can't open it.</Text>}
      {u.clash ? <Text size="sm" c="dimmed">Uses the IP address of "{u.clash}" with a different MAC address</Text> : (
        <Group gap="xs"><TextInput size="xs" aria-label={`Name for ${u.ip}`} placeholder="Name, such as TV" maxLength={60} value={name} onChange={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') void approve(); }} /><NativeSelect size="xs" aria-label={`How long ${u.ip} gets access`} data={[{ value: '0', label: 'No end' }, ...LONGER.map(([ms, label]) => ({ value: String(ms), label: `For ${label}` }))]} value={long} onChange={(e) => setLong(e.currentTarget.value)} /><Button size="compact-sm" loading={busy} onClick={() => void approve()}>Approve</Button></Group>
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
      <Title order={5}>Waiting for approval</Title>
      <Text size="sm" c="dimmed" mb="xs">These devices tried to use the gateway and are blocked. {settings.autoApprove ? 'They could not be approved automatically, or it happens within a minute.' : 'Ignore any you don\'t know.'}</Text>
      <Stack gap="xs">{unknown.map((u) => <Waiting key={u.ip} u={u} />)}</Stack>
    </Card>
  );
}

/** Off unless someone chooses otherwise: with it, anything on the local networks can use the VPN. */
function AutoApprove() {
  const s = useStatus(), confirm = useConfirm();
  const turn = async (on: boolean) => {
    if (on && !(await confirm({ title: 'Approve new devices automatically?', body: 'Any device on your local networks that uses this gateway then gets access without you looking at it, including the ones waiting now. To keep a device out, switch it off instead of deleting it.', confirmLabel: 'Switch on' }))) return;
    await act(() => saveSettings(() => ({ autoApprove: on })));
  };
  return <Switch label="Approve new devices automatically" checked={s.settings.autoApprove} onChange={(e) => void turn(e.currentTarget.checked)} />;
}

export function Clients() {
  const s = useStatus(), editor = useEditor(), connect = useConnect(), remove = useRemove(), confirm = useConfirm();
  const turn = async (list: Client[], on: boolean) => {
    const over = on ? list.filter((c) => c.access.why === 'ended' || (c.until && c.until <= Date.now())) : [];
    if (over.length && !(await confirm({ title: over.length === 1 ? `Give "${over[0].name}" access again?` : `Give ${over.length} clients access again?`, body: `Temporary access has ended for: ${over.map((c) => c.name).join(', ')}. Switching on gives access with no end. To set a new end, open the client instead.`, confirmLabel: 'Switch on' }))) return;
    await act(async () => { try { for (const c of list) await api('enableClient', { id: c.id, on }); } finally { await refresh(); } });
  };
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">Only these can use the VPN.</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('client', null)}>New client</Button></Group>
      <AutoApprove />
      <UnknownDevices />
      <DataTable rows={s.clients} id={(c) => c.id} name={(c) => c.name} onOpen={(c) => editor.open('client', c.id)} onBulkDelete={(c) => void remove(c)} empty="No clients yet. Add one, or point a device at the gateway and approve it here."
        bulk={[{ label: 'Switch on', onClick: (c) => void turn(c, true) }, { label: 'Switch off', onClick: (c) => void turn(c, false) }]}
        actions={[{ label: 'How to connect', onClick: (c) => connect({ id: c.id }) }, { label: 'Statistics', onClick: (c) => editor.open('clientstats', c.id) }, { label: 'Delete', color: 'red', onClick: (c) => void remove([c]) }]}
        columns={[
          { key: 'name', title: 'Name', card: 'title', filter: 'text', value: (c) => c.name, render: (c) => <Two sub={[accessText(c), !c.ip && c.at.length ? `Now at ${c.at.join(', ')}` : ''].filter(Boolean).join(' · ')}>{c.name}</Two> },
          { key: 'on', title: 'Access', card: 'badge', filter: 'select', value: (c) => ({ '': 'On', off: 'Off', ended: 'Ended', hours: 'Outside its hours', data: 'Data limit reached' })[c.access.why], render: (c) => <span onClick={(e) => e.stopPropagation()}><Switch checked={c.enabled && c.access.why !== 'ended'} aria-label={`Allow ${c.name}`} onChange={(e) => void turn([c], e.currentTarget.checked)} /></span> },
          { key: 'match', title: 'Known by', card: 'line', filter: 'text', value: (c) => [c.ip, c.mac].filter(Boolean).join(' ') || 'Proxy only', render: (c) => (c.ip || c.mac ? <Two sub={c.ip && c.mac}>{c.ip || c.mac}</Two> : <Badge variant="light" color="gray" size="sm" tt="none">Proxy only</Badge>) },
          { key: 'user', title: 'Proxy username', value: (c) => c.user, render: (c) => <Two sub={c.open ? `${c.open} open` : undefined}>{c.user}</Two> },
          { key: 'last', title: 'Last active', card: 'line', value: (c) => c.last, render: (c) => ago(c.last) },
          { key: 'vpn', title: 'VPN used', card: 'line', filter: 'select', value: (c) => s.profiles.find((p) => p.id === c.vpn)?.name ?? 'None today' },
          { key: 'data', title: 'Traffic', card: 'line', value: (c) => c.up + c.down, render: (c) => <div style={{ whiteSpace: 'nowrap' }}><Two sub={`${size(c.up)} up`}>{size(c.down)} down</Two><QuotaBar limit={c.limit} quota={c.quota} /></div> },
        ]} />
      <Card withBorder>
        <Title order={5}>Connect a device</Title>
        <Text size="sm" c="dimmed" mb="xs">For everything through the VPN, set these on the device and turn IPv6 off there. For one app only, use the proxy with the client's login.</Text>
        <Stack gap={6} maw={480}>
          <Line label="Gateway">{s.lan ? <Copy value={s.lan.ip} label="the gateway address" /> : 'Not known yet'}</Line>
          <Line label="DNS server">{s.lan ? <Copy value={s.lan.ip} label="the DNS address" /> : 'Not known yet'}</Line>
          <Line label="SOCKS5 proxy">{s.lan && s.settings.socks.enabled ? <Copy value={`${s.lan.ip}:${s.settings.socks.port}`} label="the proxy address" /> : 'Off'}</Line>
        </Stack>
        <Button variant="light" mt="sm" style={{ alignSelf: 'flex-start' }} onClick={() => connect({})}>Show the steps</Button>
      </Card>
    </Stack>
  );
}
