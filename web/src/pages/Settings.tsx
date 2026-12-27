import { Alert, Button, Card, Group, NumberInput, PasswordInput, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, refresh, useStatus, type Oidc, type Settings, type Status } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { act, saved, useForm, useUnsaved } from '../kit/form';
import { Copy, info, Line } from '../kit/parts';
import { about } from '../text';

export type Num = number | string;
export const between = (v: Num, lo: number, hi: number, what: string) => (v !== '' && Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? '' : `${what} must be a whole number from ${lo} to ${hi}.`);
export const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
const HOST = /^(?=.{4,253}$)[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*\.?$/i;
const IP = /^(\d{1,3}\.){3}\d{1,3}$/;

/** Each page sends only its own part. The rest is what the gateway has now. */
export async function saveSettings(part: () => Partial<Settings>) {
  const now = (await api<Status>('status')).settings;
  const r = await api<{ reconnecting?: boolean }>('settings', { ...now, ...part() });
  await refresh();
  saved(r.reconnecting ? 'Saved. The VPN is reconnecting' : 'Saved');
}
export function SaveBar<T extends object>({ f, save, label = 'Save' }: { f: ReturnType<typeof useForm<T>>; save: (d: T) => Promise<unknown>; label?: string }) {
  return <Group justify="flex-end" mt="md"><Button disabled={!f.dirty} loading={f.saving} onClick={() => void f.save(save)}>{label}</Button></Group>;
}

export function Network() {
  const s = useStatus();
  const f = useForm({ lanNets: s.settings.lanNets.join(', '), homeIp: s.settings.homeIp }, { homeIp: (d) => (!d.homeIp.trim() || IP.test(d.homeIp.trim()) || HOST.test(d.homeIp.trim()) ? '' : 'Enter an IP address such as 203.0.113.7 or a hostname such as home.example.com, or leave it blank.') });
  const named = !!s.settings.homeIp && !IP.test(s.settings.homeIp), h = s.home;
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">Which networks at home may use this gateway. Its own network, {s.lan?.own ?? 'not known yet'}, is always included.</Text>
        <TextInput {...info('Other local networks', about.lanNets)} description="Separate several with commas. Changing them reconnects the VPN." placeholder="192.168.71.0/24" {...f.text('lanNets')} />
        <TextInput {...info('Home public IP or hostname', about.homeIp)} description="Search the web for “what is my IP” on a device that doesn't use the VPN. If it changes, use a dynamic DNS name." placeholder="home.example.com" {...f.text('homeIp')} />
        {named && !f.dirty && <Text size="sm" c={h.error ? 'orange' : 'dimmed'}>{h.error ? `${h.error}.${h.ip ? ` Still using ${h.ip}.` : ''}` : h.ip ? `${s.settings.homeIp} is ${h.ip} now.` : 'Looked up once a VPN is connected.'}</Text>}
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings(() => ({ lanNets: list(d.lanNets), homeIp: d.homeIp.trim() }))} />
    </Card>
  );
}

export function Dns() {
  const s = useStatus(), d = s.dns, fromHome = !!d.seenAs && s.home.ip === d.seenAs;
  const f = useForm({ dns: s.settings.dns, bootstrapDns: s.settings.bootstrapDns.join(', ') }, {
    dns: (x) => (!x.dns.trim() || IP.test(x.dns.trim()) ? '' : 'Enter the DNS server as an IP address, or leave it blank.'),
    bootstrapDns: (x) => (list(x.bootstrapDns).every((v) => IP.test(v)) ? '' : 'Enter IP addresses separated by commas, or leave it blank.'),
  });
  useUnsaved(f.dirty);
  return (
    <Stack>
      {fromHome && <Alert color="red" title="Lookups come from your home address">Websites see DNS lookups from {d.seenAs}. Run the leak tests.</Alert>}
      <Card withBorder>
        <Title order={5} mb="xs">In use now</Title>
        <Stack gap={6} maw={560}>
          <Line label="Clients ask">{d.listen || 'Not known yet'}</Line>
          <Line label="Lookups go to">{d.upstream ? `${d.upstream}, from ${d.source}${d.silent ? `, because ${d.silent} doesn't answer` : ''}` : 'Nowhere. They are blocked while the VPN is down'}</Line>
          <Line label="Websites see lookups from">{d.seenAs || 'Not known yet'}</Line>
          <Line label="Looked up outside the VPN">{d.needed ? `Only the VPN server's own name, at ${d.bootstrap.join(', ')}` : 'Nothing. Your VPN files use IP addresses'}</Line>
        </Stack>
      </Card>
      <Card withBorder>
        <Title order={5} mb="xs">Change servers</Title>
        <Stack gap="sm" maw={716}>
          <TextInput {...info('DNS server through the VPN', about.vpnDns)} placeholder="Automatic" description="Changing it reconnects the VPN." {...f.text('dns')} />
          <TextInput {...info('DNS servers for finding the VPN server', about.bootDns)} placeholder="Automatic" description="Up to 3, separated by commas." {...f.text('bootstrapDns')} />
        </Stack>
        <SaveBar f={f} save={(x) => saveSettings(() => ({ dns: x.dns.trim(), bootstrapDns: list(x.bootstrapDns) }))} />
      </Card>
    </Stack>
  );
}

export function Proxy() {
  const s = useStatus();
  const f = useForm<{ enabled: boolean; port: number | string }>({ enabled: s.settings.socks.enabled, port: s.settings.socks.port }, { port: (d) => (Number(d.port) >= 1024 && Number(d.port) <= 65535 ? '' : 'Choose a port from 1024 to 65535.') });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">For apps that should use the VPN when the rest of the device doesn't. Each client signs in with its own username and password.</Text>
        <Switch label="Proxy on" checked={f.d.enabled} onChange={(e) => f.set({ enabled: e.currentTarget.checked })} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput {...info('Port', about.proxyPort)} min={1024} max={65535} allowDecimal={false} value={f.d.port} error={f.errors.port} onChange={(port) => f.set({ port })} onBlur={f.text('port').onBlur} />
        </SimpleGrid>
        {s.settings.socks.enabled && s.lan && <Group gap="xs"><Text size="sm" c="dimmed">Address now</Text><Copy value={`${s.lan.ip}:${s.settings.socks.port}`} label="the proxy address" /></Group>}
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings(() => ({ socks: { enabled: d.enabled, port: Number(d.port) } }))} />
    </Card>
  );
}

export function Statistics() {
  const s = useStatus().settings.stats, confirm = useConfirm(), queries = useQueryClient();
  const f = useForm<{ names: boolean; keepNames: Num; keep: Num }>(s, { keepNames: (d) => between(d.keepNames, 1, 400, 'Days to keep hostnames'), keep: (d) => between(d.keep, 7, 1825, 'Days to keep statistics') });
  useUnsaved(f.dirty);
  const num = (k: 'keepNames' | 'keep') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  const clear = async (what: 'names' | 'all') => {
    if (!(await confirm({ title: what === 'names' ? 'Delete all hostname counts?' : 'Delete all statistics?', body: what === 'names' ? 'The rest of the statistics stays.' : 'The totals of each VPN and client, their address history and the test results stay.', confirmLabel: 'Delete', danger: true }))) return;
    await act(async () => { await api('clearStats', { what }); await queries.invalidateQueries(); }, 'Deleted');
  };
  return (
    <Stack>
      <Card withBorder>
        <Stack gap="sm" maw={716}>
          <Text size="sm" c="dimmed">Everything is kept in this container only.</Text>
          <Switch label="Count the hostnames clients look up" checked={f.d.names} onChange={(e) => f.set({ names: e.currentTarget.checked })} />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <NumberInput {...info('Keep hostnames for', about.keepNames)} suffix=" days" min={1} max={400} {...num('keepNames')} />
            <NumberInput {...info('Keep the rest for', about.keep)} suffix=" days" min={7} max={1825} {...num('keep')} />
          </SimpleGrid>
        </Stack>
        <SaveBar f={f} save={(d) => saveSettings(() => ({ stats: { names: d.names, keepNames: Number(d.keepNames), keep: Number(d.keep) } }))} />
      </Card>
      <Card withBorder><Title order={5} mb="xs">Delete</Title><Group><Button variant="light" color="red" onClick={() => void clear('names')}>Delete hostname counts</Button><Button variant="light" color="red" onClick={() => void clear('all')}>Delete all statistics</Button></Group></Card>
    </Stack>
  );
}

export function Sso() {
  const { data, error } = useQuery({ queryKey: ['oidc'], queryFn: () => api<Oidc>('oidc') });
  if (error) return <Alert color="red">{error.message}</Alert>;
  return data ? <Stack><SsoForm o={data} />{data.enabled && <PasswordSwitch o={data} />}</Stack> : null;
}
function PasswordSwitch({ o }: { o: Oidc }) {
  const confirm = useConfirm(), queries = useQueryClient(), [busy, setBusy] = useState(false);
  const change = async (on: boolean) => {
    if (!on && !(await confirm({ title: 'Turn off password sign-in?', danger: true, confirmLabel: 'Turn off', listTitle: 'Before you do', list: [
      'Everyone who signed in with the password is signed out.',
      ...(o.ip ? [] : ['The provider is reached through the VPN. While the VPN is down or off, nobody can sign in here.']),
      'If single sign-on stops working, run vpngw-password-on in the container to get back in.'] }))) return;
    setBusy(true);
    await act(async () => { await api('passwordSignIn', { on }); saved(on ? 'Password sign-in is on' : 'Password sign-in is off'); });
    await queries.invalidateQueries({ queryKey: ['oidc'] }); setBusy(false);
  };
  return (
    <Card withBorder>
      <Title order={5} mb="xs">Password</Title>
      <Switch label="Allow signing in with the password" checked={o.passwords} disabled={busy || (o.passwords && !o.viaSso)} onChange={(e) => void change(e.currentTarget.checked)}
        description={!o.passwords ? 'Only single sign-on is allowed. Changing the settings above turns the password back on.' : o.viaSso ? 'Turn this off to allow only single sign-on.' : 'To turn this off, sign out and come back with single sign-on. That proves that it works.'} />
    </Card>
  );
}
function SsoForm({ o }: { o: Oidc }) {
  const queries = useQueryClient();
  const need = (k: 'issuer' | 'baseUrl', what: string) => (d: { enabled: boolean; issuer: string; baseUrl: string }) => (!d.enabled || /^https:\/\/\S+$/.test(d[k].trim()) ? '' : `${what} must start with https://.`);
  const f = useForm({ enabled: !!o.enabled, issuer: o.issuer ?? '', baseUrl: o.baseUrl || location.origin, clientId: o.clientId ?? '', secret: '', users: (o.users ?? []).join(', '), groups: (o.groups ?? []).join(', '), ip: o.ip ?? '', ca: o.ca ?? '' }, {
    issuer: need('issuer', 'The issuer'), baseUrl: need('baseUrl', 'This page\'s address'),
    clientId: (d) => (d.enabled && !d.clientId.trim() ? 'Enter the client ID from your provider.' : ''),
    secret: (d) => (d.enabled && !d.secret && !o.hasSecret ? 'Enter the client secret from your provider.' : ''),
    users: (d) => (d.enabled && !list(d.users).length && !list(d.groups).length ? 'List at least one user or group. Otherwise anyone at the provider could sign in.' : ''),
  });
  useUnsaved(f.dirty);
  const save = async (d: typeof f.d) => {
    const r = await api<{ passwordsBack?: boolean }>('oidcSave', { ...d, users: list(d.users), groups: list(d.groups) });
    saved(r.passwordsBack ? 'Saved. Password sign-in is on again until you turn it off with the new settings' : d.enabled ? 'Saved. The provider answered correctly' : 'Saved. Single sign-on is off');
    await queries.invalidateQueries({ queryKey: ['oidc'] });
  };
  const off = !f.d.enabled;
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">Sign in with your own OIDC provider, next to the web password or instead of it.</Text>
        <Switch label="Allow single sign-on" checked={f.d.enabled} onChange={(e) => f.set({ enabled: e.currentTarget.checked })} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput {...info('Issuer', about.issuer)} placeholder="https://auth.example.com" disabled={off} {...f.text('issuer')} />
          <TextInput {...info('This page\'s address', about.baseUrl)} disabled={off} {...f.text('baseUrl')} />
          <TextInput label="Client ID" autoComplete="off" disabled={off} {...f.text('clientId')} />
          <PasswordInput label="Client secret" autoComplete="new-password" description={o.hasSecret ? 'Leave blank to keep the saved one.' : undefined} disabled={off} {...f.text('secret')} />
          <TextInput {...info('Allowed users', about.users)} disabled={off} {...f.text('users')} />
          <TextInput {...info('Allowed groups', about.groups)} disabled={off} {...f.text('groups')} />
        </SimpleGrid>
        <TextInput {...info('Provider\'s local IP', about.oidcIp)} description="Leave blank for a provider on the internet." disabled={off} {...f.text('ip')} />
        <Textarea {...info('Private certificate', about.oidcCa)} autosize minRows={2} maxRows={8} spellCheck={false} disabled={off} {...f.text('ca')} />
        <div><Text size="sm" fw={500} mb={4}>Redirect address to enter at the provider</Text><Copy value={`${f.d.baseUrl.trim().replace(/\/+$/, '')}/oidc/callback`} label="the redirect address" /></div>
      </Stack>
      <SaveBar f={f} save={save} />
    </Card>
  );
}

export function Password() {
  const f = useForm({ current: '', next: '', repeat: '' }, {
    current: (d) => (d.current ? '' : 'Enter your current password.'),
    next: (d) => (d.next.length >= 10 ? '' : 'Use at least 10 characters for the new password.'),
    repeat: (d) => (d.repeat === d.next ? '' : 'The two new passwords are different. Type it again.'),
  });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Stack gap="sm" maw={400}>
        <Text size="sm" c="dimmed">Changing it signs everyone out, including you.</Text>
        <PasswordInput label="Current password" autoComplete="current-password" {...f.text('current')} />
        <PasswordInput label="New password" autoComplete="new-password" description="10 or more characters." {...f.text('next')} />
        <PasswordInput label="New password again" autoComplete="new-password" {...f.text('repeat')} />
      </Stack>
      <SaveBar f={f} label="Change password" save={async (d) => { await api('password', { current: d.current, next: d.next }); saved('Password changed. Sign in with the new one'); await refresh(); }} />
    </Card>
  );
}
