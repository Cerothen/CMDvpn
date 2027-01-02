import { Alert, Button, Card, Fieldset, Group, NumberInput, PasswordInput, SegmentedControl, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, refresh, useStatus, type Oidc, type Settings, type Status } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { act, saved, useForm, useUnsaved } from '../kit/form';
import { info } from '../help/help';
import { Copy, Line } from '../kit/parts';
import { t } from '../i18n';
import { say } from '../app/gateway';
import { Blocklists, dnsError, DnsPick, DnsTrouble, fromDns, lookupsNow, toDns } from './Lookups';
import { Option } from '../kit/Option';

export type Num = number | string;
export const between = (v: Num, lo: number, hi: number, what: string) => (v !== '' && Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? '' : t('settings.mustBeAWholeNumber', { what, lo, hi }));
export const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
const HOST = /^(?=.{4,253}$)[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*\.?$/i;
const IP = /^(\d{1,3}\.){3}\d{1,3}$/;

/** Each page sends only its own part. The rest is what the gateway has now. */
export async function saveSettings(part: (now: Settings) => Partial<Settings>) {
  const now = (await api<Status>('status')).settings;
  const r = await api<{ reconnecting?: boolean }>('settings', { ...now, ...part(now) });
  await refresh();
  saved(r.reconnecting ? t('common.savedTheVpnIsReconnecting') : t('common.saved'));
}
export function SaveBar<T extends object>({ f, save, label = t('common.save') }: { f: ReturnType<typeof useForm<T>>; save: (d: T) => Promise<unknown>; label?: string }) {
  return <Group justify="flex-end" mt="md"><Button disabled={!f.dirty} loading={f.saving} onClick={() => void f.save(save)}>{label}</Button></Group>;
}

export function Network() {
  const s = useStatus();
  const f = useForm({ lanNets: s.settings.lanNets.join(', '), homeIp: s.settings.homeIp, isoNet: s.settings.isoNet }, { homeIp: (d) => (!d.homeIp.trim() || IP.test(d.homeIp.trim()) || HOST.test(d.homeIp.trim()) ? '' : t('settings.enterAnIpAddressSuch')) });
  const named = !!s.settings.homeIp && !IP.test(s.settings.homeIp), h = s.home;
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('settings.whichNetworksAtHomeMay', { x: s.lan?.own ?? t('settings.notKnownYet') })}</Text>
        <Option id="lanNets"><TextInput {...info(t('settings.otherLocalNetworks'), t('about.lanNets'))} description={t('settings.separateSeveralWithCommasChanging')} placeholder="192.168.71.0/24" {...f.text('lanNets')} /></Option>
        <Option id="homeIp"><TextInput {...info(t('settings.homePublicIpOrHostname'), t('about.homeIp'))} description={t('settings.searchTheWebForWhat')} placeholder="home.example.com" {...f.text('homeIp')} /></Option>
        {named && !f.dirty && <Text size="sm" c={h.error ? 'orange' : 'dimmed'}>{h.error ? [`${say(h.error)}.`, h.ip ? t('settings.stillUsing', { ip: h.ip }) : ''].join(' ') : h.ip ? t('settings.isNow', { homeIp: s.settings.homeIp, ip: h.ip }) : t('settings.lookedUpOnceAVpn')}</Text>}
        <Option id="isoNet"><TextInput {...info(t('isolated.addressesForIsolated'), t('about.isoNet'))} description={t('isolated.changingThem')} placeholder="10.213.0.0/18" {...f.text('isoNet')} /></Option>
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings(() => ({ lanNets: list(d.lanNets), homeIp: d.homeIp.trim(), isoNet: d.isoNet.trim() }))} />
    </Card>
  );
}

export function Dns() {
  const s = useStatus(), d = s.dns, fromHome = !!d.seenAs && s.home.ip === d.seenAs;
  const f = useForm({ dns: fromDns(s.settings.dns), bootstrapDns: s.settings.bootstrapDns.join(', ') }, {
    dns: (x) => dnsError(x.dns),
    bootstrapDns: (x) => (list(x.bootstrapDns).every((v) => IP.test(v)) ? '' : t('settings.enterIpAddressesSeparatedBy')),
  });
  useUnsaved(f.dirty);
  return (
    <Stack>
      <DnsTrouble />
      {fromHome && <Alert color="red" title={t('settings.lookupsComeFromYourHome')}>{t('settings.websitesSeeDnsLookupsFrom', { seenAs: d.seenAs })}</Alert>}
      <Card withBorder>
        <Title order={5} mb="xs">{t('settings.inUseNow')}</Title>
        <Stack gap={6} maw={560}>
          <Line label={t('settings.clientsAsk')}>{d.listen || t('common.notKnownYet')}</Line>
          <Line label={t('settings.lookupsGoTo')}><span style={{ overflowWrap: 'anywhere' }}>{lookupsNow(s)}</span></Line>
          <Line label={t('settings.websitesSeeLookupsFrom')}>{d.seenAs || t('common.notKnownYet')}</Line>
          <Line label={t('settings.lookedUpOutsideTheVpn')}>{d.needed ? t('settings.onlyTheVpnServersOwn', { x: d.bootstrap.join(', ') }) : t('settings.nothingYourVpnFilesUse')}</Line>
        </Stack>
      </Card>
      <Card withBorder>
        <Title order={5} mb="xs">{t('settings.changeServers')}</Title>
        <Stack gap="sm" maw={716}>
          <Option id="dns"><DnsPick value={f.d.dns} error={f.errors.dns} onChange={(dns) => f.set({ dns })} /></Option>
          <Option id="bootstrapDns"><TextInput {...info(t('settings.dnsServersForFindingThe'), t('about.bootDns'))} placeholder={t('settings.automatic')} description={t('settings.upTo3SeparatedBy')} {...f.text('bootstrapDns')} /></Option>
        </Stack>
        <SaveBar f={f} save={(x) => saveSettings(() => ({ dns: toDns(x.dns), bootstrapDns: list(x.bootstrapDns) }))} />
      </Card>
      <Blocklists />
    </Stack>
  );
}

const portProblem = (v: Num) => (Number.isInteger(Number(v)) && Number(v) >= 1024 && Number(v) <= 65535 ? '' : t('settings.chooseAPortFrom1024'));
const sitesOf = (v: string) => v.split(/[\s,;]+/).filter(Boolean);
export function Proxy() {
  const s = useStatus(), { socks, http, pac } = s.settings, at = (port: number) => `${s.lan?.ip ?? ''}:${port}`;
  const f = useForm<{ socksOn: boolean; port: Num; httpOn: boolean; httpPort: Num; pacOn: boolean; pacMode: 'only' | 'except'; pacSites: string }>(
    { socksOn: socks.enabled, port: socks.port, httpOn: http.enabled, httpPort: http.port, pacOn: pac.enabled, pacMode: pac.mode, pacSites: pac.sites.join('\n') }, {
      port: (d) => portProblem(d.port),
      httpPort: (d) => portProblem(d.httpPort) || (Number(d.port) === Number(d.httpPort) ? t('settings.theTwoProxiesNeed') : ''),
      pacSites: (d) => (d.pacOn && d.pacMode === 'only' && !sitesOf(d.pacSites).length ? t('settings.enterAtLeastOneWebsite') : ''),
    });
  useUnsaved(f.dirty);
  const narrow = useMediaQuery('(max-width: 36em)');
  const save = (d: typeof f.d) => saveSettings(() => ({ socks: { enabled: d.socksOn, port: Number(d.port) }, http: { enabled: d.httpOn, port: Number(d.httpPort) }, pac: { enabled: d.pacOn, mode: d.pacMode, sites: sitesOf(d.pacSites) } }));
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('settings.forAppsThatShouldUse')}</Text>
        <Fieldset legend={t('common.socks5Proxy')}>
          <Stack gap="sm">
            <Option id="socksOn"><Switch label={t('settings.socks5On')} checked={f.d.socksOn} onChange={(e) => f.set({ socksOn: e.currentTarget.checked })} /></Option>
            <Option id="proxyPort"><NumberInput maw={340} {...info(t('settings.socks5Port'), t('about.proxyPort'))} min={1024} max={65535} allowDecimal={false} value={f.d.port} error={f.errors.port} onChange={(port) => f.set({ port })} onBlur={f.text('port').onBlur} /></Option>
            {socks.enabled && s.lan && <Group gap="xs"><Text size="sm" c="dimmed">{t('settings.addressNow')}</Text><Copy value={at(socks.port)} label={t('common.theProxyAddress')} /></Group>}
          </Stack>
        </Fieldset>
        <Fieldset legend={t('common.httpProxy')}>
          <Stack gap="sm">
            <Option id="httpOn"><Switch {...info(t('settings.httpOn'), t('about.httpProxy'))} checked={f.d.httpOn} onChange={(e) => f.set({ httpOn: e.currentTarget.checked })} /></Option>
            <Option id="httpPort"><NumberInput maw={340} {...info(t('settings.httpPort'), t('about.proxyPort'))} min={1024} max={65535} allowDecimal={false} value={f.d.httpPort} error={f.errors.httpPort} onChange={(httpPort) => f.set({ httpPort })} onBlur={f.text('httpPort').onBlur} /></Option>
            {http.enabled && s.lan && <Group gap="xs"><Text size="sm" c="dimmed">{t('settings.addressNow')}</Text><Copy value={at(http.port)} label={t('common.theProxyAddress')} /></Group>}
          </Stack>
        </Fieldset>
        <Fieldset legend={t('common.automaticSetup')}>
          <Stack gap="sm">
            <Option id="pacOn"><Switch {...info(t('settings.pacOn'), t('about.pac'))} description={f.d.httpOn ? undefined : t('settings.pacNeedsHttp')} checked={f.d.pacOn} onChange={(e) => f.set({ pacOn: e.currentTarget.checked })} /></Option>
            {f.d.pacOn && <>
              <SegmentedControl aria-label={t('settings.whichWebsites')} style={{ alignSelf: 'flex-start' }} orientation={narrow ? 'vertical' : 'horizontal'} value={f.d.pacMode} onChange={(v) => f.set({ pacMode: v as 'only' | 'except' })} data={[{ value: 'only', label: t('settings.onlyTheseWebsites') }, { value: 'except', label: t('settings.allExceptThese') }]} />
              <Option id="pacSites"><Textarea {...info(t('settings.websites'), t('about.pacSites'))} description={t('settings.oneOnEachLine')} placeholder="example.com" autosize minRows={3} maxRows={12} spellCheck={false} {...f.text('pacSites')} /></Option>
            </>}
            {http.enabled && pac.enabled && s.lan && <Group gap="xs"><Text size="sm" c="dimmed">{t('connect.setupAddress')}</Text><Copy value={`http://${at(http.port)}/proxy.pac`} label={t('connect.theSetupAddress')} /></Group>}
          </Stack>
        </Fieldset>
      </Stack>
      <SaveBar f={f} save={save} />
    </Card>
  );
}

export function Statistics() {
  const s = useStatus().settings.stats, confirm = useConfirm(), queries = useQueryClient();
  const f = useForm<{ names: boolean; keepNames: Num; keep: Num; keepActivity: Num; keepLog: Num }>(s, { keepNames: (d) => between(d.keepNames, 1, 400, t('settings.daysToKeepHostnames')), keep: (d) => between(d.keep, 7, 1825, t('settings.daysToKeepStatistics')),
    keepActivity: (d) => between(d.keepActivity, 1, 1825, t('settings.keepActivityFor')), keepLog: (d) => between(d.keepLog, 1, 90, t('settings.keepLogFor')) });
  useUnsaved(f.dirty);
  const num = (k: 'keepNames' | 'keep' | 'keepActivity' | 'keepLog') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  const clear = async (what: 'names' | 'all') => {
    if (!(await confirm({ title: what === 'names' ? t('settings.deleteAllHostnameCounts') : t('settings.deleteAllStatistics'), body: what === 'names' ? t('settings.theRestOfTheStatistics') : t('settings.theTotalsOfEachVpn'), confirmLabel: t('common.delete'), danger: true }))) return;
    await act(async () => { await api('clearStats', { what }); await queries.invalidateQueries(); }, t('common.deleted'));
  };
  const empty = async (what: 'activity' | 'log') => {
    if (!(await confirm({ title: what === 'log' ? t('settings.deleteTheLog') : t('settings.deleteTheActivity'), confirmLabel: t('common.delete'), danger: true }))) return;
    await act(async () => { await api('clearLog', { what }); await queries.invalidateQueries(); }, t('common.deleted'));
  };
  return (
    <Stack>
      <Card withBorder>
        <Stack gap="sm" maw={716}>
          <Text size="sm" c="dimmed">{t('settings.everythingIsKeptInThis')}</Text>
          <Option id="countNames"><Switch label={t('settings.countTheHostnamesClientsLook')} checked={f.d.names} onChange={(e) => f.set({ names: e.currentTarget.checked })} /></Option>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Option id="keepNames"><NumberInput {...info(t('settings.keepHostnamesFor'), t('about.keepNames'))} suffix={t('settings.days')} min={1} max={400} {...num('keepNames')} /></Option>
            <Option id="keep"><NumberInput {...info(t('settings.keepTheRestFor'), t('about.keep'))} suffix={t('settings.days')} min={7} max={1825} {...num('keep')} /></Option>
            <Option id="keepActivity"><NumberInput {...info(t('settings.keepActivityFor'), t('about.keepActivity'))} suffix={t('settings.days')} min={1} max={1825} {...num('keepActivity')} /></Option>
            <Option id="keepLog"><NumberInput {...info(t('settings.keepLogFor'), t('about.keepLog'))} suffix={t('settings.days')} min={1} max={90} {...num('keepLog')} /></Option>
          </SimpleGrid>
        </Stack>
        <SaveBar f={f} save={(d) => saveSettings(() => ({ stats: { names: d.names, keepNames: Number(d.keepNames), keep: Number(d.keep), keepActivity: Number(d.keepActivity), keepLog: Number(d.keepLog) } }))} />
      </Card>
      <Card withBorder><Title order={5} mb="xs">{t('common.delete')}</Title><Option id="deleteStatistics"><Group><Button variant="light" color="red" onClick={() => void clear('names')}>{t('settings.deleteHostnameCounts')}</Button><Button variant="light" color="red" onClick={() => void clear('all')}>{t('settings.deleteAllStatistics2')}</Button><Button variant="light" color="red" onClick={() => void empty('activity')}>{t('settings.deleteActivity')}</Button><Button variant="light" color="red" onClick={() => void empty('log')}>{t('settings.deleteLog')}</Button></Group></Option></Card>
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
    if (!on && !(await confirm({ title: t('settings.turnOffPasswordSignIn'), danger: true, confirmLabel: t('settings.turnOff'), listTitle: t('settings.beforeYouDo'), list: [
      t('settings.everyoneWhoSignedInWith'),
      ...(o.ip ? [] : [t('settings.theProviderIsReachedThrough')]),
      t('settings.ifSingleSignOnStops')] }))) return;
    setBusy(true);
    await act(async () => { await api('passwordSignIn', { on }); saved(on ? t('settings.passwordSignInIsOn') : t('settings.passwordSignInIsOff')); });
    await queries.invalidateQueries({ queryKey: ['oidc'] }); setBusy(false);
  };
  return (
    <Card withBorder>
      <Title order={5} mb="xs">{t('common.password')}</Title>
      <Option id="passwordSignIn"><Switch label={t('settings.allowSigningInWithThe')} checked={o.passwords} disabled={busy || (o.passwords && !o.viaSso)} onChange={(e) => void change(e.currentTarget.checked)}
        description={!o.passwords ? t('settings.onlySingleSignOnIs') : o.viaSso ? t('settings.turnThisOffToAllow') : t('settings.toTurnThisOffSign')} /></Option>
    </Card>
  );
}
function SsoForm({ o }: { o: Oidc }) {
  const queries = useQueryClient();
  const need = (k: 'issuer' | 'baseUrl', what: string) => (d: { enabled: boolean; issuer: string; baseUrl: string }) => (!d.enabled || /^https:\/\/\S+$/.test(d[k].trim()) ? '' : t('settings.mustStartWithHttps', { what }));
  const f = useForm({ enabled: !!o.enabled, issuer: o.issuer ?? '', baseUrl: o.baseUrl || location.origin, clientId: o.clientId ?? '', secret: '', users: (o.users ?? []).join(', '), groups: (o.groups ?? []).join(', '), ip: o.ip ?? '', ca: o.ca ?? '' }, {
    issuer: need('issuer', t('settings.theIssuer')), baseUrl: need('baseUrl', t('settings.thisPagesAddress')),
    clientId: (d) => (d.enabled && !d.clientId.trim() ? t('settings.enterTheClientIdFrom') : ''),
    secret: (d) => (d.enabled && !d.secret && !o.hasSecret ? t('settings.enterTheClientSecretFrom') : ''),
    users: (d) => (d.enabled && !list(d.users).length && !list(d.groups).length ? t('settings.listAtLeastOneUser') : ''),
  });
  useUnsaved(f.dirty);
  const save = async (d: typeof f.d) => {
    const r = await api<{ passwordsBack?: boolean }>('oidcSave', { ...d, users: list(d.users), groups: list(d.groups) });
    saved(r.passwordsBack ? t('settings.savedPasswordSignInIs') : d.enabled ? t('settings.savedTheProviderAnsweredCorrectly') : t('settings.savedSingleSignOnIs'));
    await queries.invalidateQueries({ queryKey: ['oidc'] });
  };
  const off = !f.d.enabled;
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('settings.signInWithYourOwn')}</Text>
        <Option id="sso"><Switch label={t('settings.allowSingleSignOn')} checked={f.d.enabled} onChange={(e) => f.set({ enabled: e.currentTarget.checked })} /></Option>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="issuer"><TextInput {...info(t('settings.issuer'), t('about.issuer'))} placeholder="https://auth.example.com" disabled={off} {...f.text('issuer')} /></Option>
          <Option id="baseUrl"><TextInput {...info(t('settings.thisPagesAddress'), t('about.baseUrl'))} disabled={off} {...f.text('baseUrl')} /></Option>
          <Option id="clientId"><TextInput label={t('settings.clientId')} autoComplete="off" disabled={off} {...f.text('clientId')} /></Option>
          <Option id="clientSecret"><PasswordInput label={t('settings.clientSecret')} autoComplete="new-password" description={o.hasSecret ? t('common.leaveBlankToKeepThe') : undefined} disabled={off} {...f.text('secret')} /></Option>
          <Option id="users"><TextInput {...info(t('settings.allowedUsers'), t('about.users'))} disabled={off} {...f.text('users')} /></Option>
          <Option id="groups"><TextInput {...info(t('settings.allowedGroups'), t('about.groups'))} disabled={off} {...f.text('groups')} /></Option>
        </SimpleGrid>
        <Option id="oidcIp"><TextInput {...info(t('settings.providersLocalIp'), t('about.oidcIp'))} description={t('settings.leaveBlankForAProvider')} disabled={off} {...f.text('ip')} /></Option>
        <Option id="oidcCa"><Textarea {...info(t('settings.privateCertificate'), t('about.oidcCa'))} autosize minRows={2} maxRows={8} spellCheck={false} disabled={off} {...f.text('ca')} /></Option>
        <Option id="redirect"><Text size="sm" fw={500} mb={4}>{t('settings.redirectAddressToEnterAt')}</Text><Copy value={`${f.d.baseUrl.trim().replace(/\/+$/, '')}/oidc/callback`} label={t('settings.theRedirectAddress')} /></Option>
      </Stack>
      <SaveBar f={f} save={save} />
    </Card>
  );
}

export function Password() {
  const f = useForm({ current: '', next: '', repeat: '' }, {
    current: (d) => (d.current ? '' : t('settings.enterYourCurrentPassword')),
    next: (d) => (d.next.length >= 10 ? '' : t('settings.useAtLeast10Characters')),
    repeat: (d) => (d.repeat === d.next ? '' : t('settings.theTwoNewPasswordsAre')),
  });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Stack gap="sm" maw={400}>
        <Text size="sm" c="dimmed">{t('settings.changingItSignsEveryoneOut')}</Text>
        <Option id="webPassword"><PasswordInput label={t('settings.currentPassword')} autoComplete="current-password" {...f.text('current')} /></Option>
        <PasswordInput label={t('settings.newPassword')} autoComplete="new-password" description={t('settings.n10OrMoreCharacters')} {...f.text('next')} />
        <PasswordInput label={t('settings.newPasswordAgain')} autoComplete="new-password" {...f.text('repeat')} />
      </Stack>
      <SaveBar f={f} label={t('common.changePassword')} save={async (d) => { await api('password', { current: d.current, next: d.next }); saved(t('settings.passwordChangedSignInWith')); await refresh(); }} />
    </Card>
  );
}
