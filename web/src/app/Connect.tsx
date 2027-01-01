import { Alert, Button, Group, List, Modal, SegmentedControl, SimpleGrid, Stack, Tabs, Text, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Copy, CopyBlock, Line } from '../kit/parts';
import { useStatus, type Client, type Login, type Status } from './api';
import { IsolatedSteps } from './ConnectIsolated';
import { container, containerIpv6, containerOk, interfaces, linux, windows, type Target } from './connectCommands';
import { DeviceCode } from '../pages/WireGuard';
import { t } from '../i18n';

interface Ask { /** Blank: any device. */ id?: string; /** Only right after it was made: the one time its password is known. */ login?: Login; /** It was approved because it uses the gateway already. */ already?: boolean }
const Ctx = createContext<(a: Ask) => void>(() => {});
/** Shows how to set up a device for this gateway, with the addresses to enter. */
export const useConnect = () => useContext(Ctx);

const num = (ip: string) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0);
const inNet = (ip: string, cidr: string) => { const [net, bits] = cidr.split('/'), size = 2 ** (32 - Number(bits)); return Math.floor(num(ip) / size) === Math.floor(num(net) / size); };
const maskOf = (bits: number) => [0, 1, 2, 3].map((i) => 256 - 2 ** (8 - Math.min(8, Math.max(0, bits - i * 8)))).join('.');
/** Made up by the device itself, as phones do for each Wi-Fi network, and not the one it came with. */
const isPrivate = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) > 0;

const CLOSED = () => ({ off: t('connect.thisClientIsSwitchedOff'), ended: t('connect.accessHasEndedForThis'), hours: t('connect.thisClientHasNoAccess'), data: t('connect.thisClientHasReachedIts') });
const V6 = () => t('connect.ifYourHomeNetworkHas');

/** What the MAC address asks of a device: it has to keep showing the one that was entered. */
function macStep(mac: string, own: string, made: string) {
  if (!mac) return [];
  return [isPrivate(mac) ? t('connect.looksLikeAPrivateAddress', { mac, made }) : own];
}

function steps(c: Client | undefined): { id: string; label: string; list: string[]; /** Ways to do the first step, by brand. */ brands?: string[]; note: string[] }[] {
  const mac = c?.mac ?? '';
  return [
    { id: 'windows', label: t('connect.windows'), list: [
      t('connect.pressWindowsRTypeNcpa'),
      t('connect.clearTheBoxAtInternet'),
      t('connect.selectInternetProtocolVersion4'),
      t('connect.chooseUseTheFollowingIp'),
      t('connect.enterTheDnsServerAs'),
      ...macStep(mac, t('connect.onWiFiTurnOff'), t('connect.leaveRandomHardwareAddressesAs'))],
    note: [t('connect.ifWiFiAndA')] },
    { id: 'linux', label: 'Linux', list: [],
    note: [t('connect.withoutNetworkManager'), t('connect.ifWiFiAndA')] },
    { id: 'iphone', label: 'iPhone', list: [
      t('connect.openSettingsWiFiAnd'),
      ...macStep(mac, t('connect.setPrivateWiFiAddress'), t('connect.setPrivateWiFiAddress2')),
      t('connect.tapConfigureIpManualEnter'),
      t('connect.tapConfigureDnsManualRemove')],
    note: [t('connect.phonesCantTurnIpv6Off', { x: V6() }), t('connect.onMobileDataOrAnother')] },
    { id: 'android', label: t('connect.android'), list: [
      t('connect.openSettingsNetworkInternetInternet'),
      ...macStep(mac, t('connect.underPrivacyChooseUseDevice'), t('connect.leaveThePrivacyOrMac')),
      t('connect.editTheNetworkThePencil'),
      t('connect.enterTheIpAddressGateway')],
    note: [t('connect.phonesCantTurnIpv6Off', { x: V6() }), t('connect.onMobileDataOrAnother2')] },
    { id: 'tv', label: 'TV', list: [
      t('connect.openTheSettingsOfThe'),
      t('connect.enterTheIpAddressSubnet'),
      ...macStep(mac, t('connect.ifTheTvHasA'), t('connect.ifTheTvHasA2'))],
    brands: [
      t('connect.googleTvAndAndroidTv'),
      t('connect.samsungNetworkStatusIpSettings'),
      t('connect.lgNetworkYourConnectionAdvanced'),
      t('connect.appleTvSettingsNetworkYour')],
    note: [t('connect.someSuchAsRokuHave'), t('connect.mostTvsCantTurnIpv6', { x: V6() })] },
  ];
}

const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)(\.(?!$)|$)){4}$/;
/** Why a device can't have this address, or '' if it can. */
function ipProblem(ip: string, lan: NonNullable<Status['lan']>, clients: Client[], c?: Client) {
  const size = 2 ** (32 - Number(lan.own.split('/')[1]));
  if (!IPV4.test(ip) || !inNet(ip, lan.own) || num(ip) % size === 0 || num(ip) % size === size - 1) return t('connect.enterAFreeAddressIn', { own: lan.own });
  if (ip === lan.ip || ip === lan.router) return t('connect.thatIsTheAddressOf');
  const other = clients.find((x) => x.ip === ip && x.id !== c?.id);
  return other ? t('connect.alreadyUsesThatAddress', { name: other.name }) : '';
}
/** Asks for what the commands need and the client doesn't say. They are shown once it is there. */
function Commands({ kind, c, ip, setIp }: { kind: 'windows' | 'linux' | 'proxmox'; c?: Client; ip: string; setIp: (ip: string) => void }) {
  const s = useStatus(), lan = s.lan!, [id, setId] = useState(''), bits = Number(lan.own.split('/')[1]), mac = c?.mac ?? '';
  const wrong = c?.ip ? '' : ipProblem(ip, lan, s.clients, c), box = kind === 'proxmox', badId = !containerOk(id);
  const to: Target = { ip, bits, mask: maskOf(bits), gw: lan.ip };
  return (
    <Stack gap="sm">
      {(box || !c?.ip) && (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {box && <TextInput label={t('connect.containerNumber')} placeholder="105" inputMode="numeric" value={id} onChange={(e) => setId(e.currentTarget.value.trim())} error={id && badId ? t('connect.enterTheNumberOfThe') : undefined} />}
          {!c?.ip && <TextInput label={t('connect.addressForTheDevice')} placeholder={lan.ip.replace(/\d+$/, '50')} value={ip} onChange={(e) => setIp(e.currentTarget.value.trim())} description={t('connect.aFreeOneInThat', { own: lan.own })} inputWrapperOrder={['label', 'input', 'description', 'error']} error={ip && wrong ? wrong : undefined} />}
        </SimpleGrid>
      )}
      {wrong || (box && badId) ? <Text size="sm" c="dimmed">{box ? t('connect.fillThisInToSeeContainer') : t('connect.fillThisInToSee')}</Text>
        : kind === 'windows' ? <><Text size="sm">{t('connect.openTerminalAsAdministrator')}</Text><CopyBlock value={windows(to)} /></>
        : kind === 'linux' ? <><Text size="sm">{t('connect.runThisOnTheDevice')}</Text><CopyBlock value={linux(to)} /></>
        : (
          <>
            <Text size="sm">{t('connect.runThisOnTheProxmox')}</Text>
            <CopyBlock value={container(id, to)} />
            <Text size="sm">{t('connect.itKeepsTheVlanTag')}{mac && ` ${t('connect.itMustShowHwaddr', { mac: mac.toUpperCase() })}`}</Text>
            <Alert color="orange">{t('connect.ifItHasMoreThan')}<CopyBlock value={interfaces(id)} /></Alert>
            <Text size="sm">{t('connect.thenTurnIpv6OffInside')}</Text>
            <CopyBlock value={containerIpv6(id)} />
          </>
        )}
      {kind === 'windows' && macStep(mac, t('connect.onWiFiTurnOff'), t('connect.leaveRandomHardwareAddressesAs')).map((x) => <Text key={x} size="sm">{x}</Text>)}
      {kind === 'linux' && mac && <Text size="sm">{t('connect.onWiFiLinuxMayShow', { mac })}</Text>}
    </Stack>
  );
}

type ProxyKind = 'auto' | 'http' | 'socks';
/** The proxies that this client, or any if there is none, can use now. */
function proxiesOf({ socks, http, pac }: Status['settings'], c?: Client): ProxyKind[] {
  const may = (way: 'http' | 'socks') => !c || c.ways.includes(way), web = http.enabled && may('http');
  return [...(web && pac.enabled ? ['auto' as const] : []), ...(web ? ['http' as const] : []), ...(socks.enabled && may('socks') ? ['socks' as const] : [])];
}
function ProxySteps({ c, login }: { c?: Client; login?: Login }) {
  const s = useStatus(), { socks, http, pac } = s.settings, kinds = proxiesOf(s.settings, c), [pick, setPick] = useState<ProxyKind>('auto');
  if (!kinds.length) return <Alert color="orange">{c && !c.ways.some((w) => w === 'socks' || w === 'http') ? t('connect.noProxyForThisClient') : t('connect.theProxyIsSwitchedOff')}</Alert>;
  const now = kinds.includes(pick) ? pick : kinds[0], port = now === 'socks' ? socks.port : http.port;
  const label = { auto: t('common.automaticSetup'), http: t('connect.http'), socks: t('connect.socks5') };
  const todo = {
    auto: [t('connect.autoWindows'), t('connect.autoIphone'), t('connect.autoAndroid'), t('connect.autoFirefox')],
    http: [t('connect.openTheProxySettingsOf'), t('connect.chooseHttpAndEnterThe'), t('connect.signInWhenItAsks')],
    socks: [t('connect.openTheProxySettingsOf'), t('connect.chooseSocks5AndEnterThe'), t('connect.ifTheAppOffersTo')],
  }[now];
  return (
    <Stack gap="sm">
      {kinds.length > 1 && <SegmentedControl aria-label={t('common.type')} value={now} onChange={(v) => setPick(v as ProxyKind)} data={kinds.map((value) => ({ value, label: label[value] }))} />}
      {now === 'auto' && <Text size="sm">{pac.mode === 'only' ? t('connect.onlyTheseUseTheVpn', { x: pac.sites.slice(0, 5).join(', '), n: pac.sites.length }) : pac.sites.length ? t('connect.allButTheseUseTheVpn', { x: pac.sites.slice(0, 5).join(', '), n: pac.sites.length }) : t('connect.everyWebsiteUsesTheVpn')}</Text>}
      <Stack gap={6}>
        {now === 'auto' ? <Line label={t('connect.setupAddress')}>{s.lan ? <Copy value={`http://${s.lan.ip}:${port}/proxy.pac`} label={t('connect.theSetupAddress')} /> : t('common.notKnownYet')}</Line> : (
          <>
            <Line label={t('common.type')}>{now === 'http' ? t('connect.http') : t('connect.socks5')}</Line>
            <Line label={t('common.server')}>{s.lan ? <Copy value={s.lan.ip} label={t('common.theProxyAddress')} /> : t('common.notKnownYet')}</Line>
            <Line label={t('common.port')}><Copy value={String(port)} label={t('connect.thePort')} /></Line>
          </>
        )}
        {(login || c) && <Line label={t('common.username')}><Copy value={login?.user ?? c!.user} label={t('common.theUsername')} /></Line>}
        <Line label={t('common.password')}>{login ? <Copy value={login.pass} label={t('common.thePassword')} /> : t('connect.shownOnlyWhenItIs')}</Line>
      </Stack>
      {login ? <Text size="sm">{t('common.copyThePasswordNowIt')}</Text> : <Text size="sm">{c ? t('connect.ifYouNoLongerHave') : t('connect.eachClientHasItsOwn')}</Text>}
      {now === 'auto' && <Text size="sm">{t('connect.enterTheSetupAddress')}</Text>}
      <List type={now === 'auto' ? 'unordered' : 'ordered'} size="sm" spacing="xs">{todo.map((x) => <List.Item key={x}>{x}</List.Item>)}</List>
      <Text size="sm" c="dimmed">{[{ auto: t('connect.appsMayIgnoreIt'), http: t('connect.onlyAppsWithThisProxy'), socks: t('connect.onlyThatAppUsesThe') }[now], c?.ip ? t('connect.thisLoginOnlyWorksFrom', { ip: c.ip }) : '', now === 'auto' && pac.mode === 'only' ? t('connect.onlyIfOnTheList') : ''].filter(Boolean).join(' ')}</Text>
    </Stack>
  );
}

function Steps({ c, login, already }: { c?: Client; login?: Login; already?: boolean }) {
  const s = useStatus(), lan = s.lan, bits = Number(lan?.own.split('/')[1]);
  const off = !!c && !c.ways.includes('gateway'), only = !!c && !c.ip && !c.mac, far = !off && !!c?.ip && !!lan && !inNet(c.ip, lan.own);
  const [ip, setIp] = useState(c?.ip || (lan && c?.at.find((x) => inNet(x, lan.own))) || ''), [how, setHow] = useState('commands');
  const proxy = !c || c.ways.some((w) => w === 'socks' || w === 'http'), tunnel = !!c && s.settings.wg.enabled; // making a code also switches this way on for the client
  const closed = c?.access.why ? CLOSED()[c.access.why] : '';
  if (c?.port) return <Stack gap="sm">{closed && <Alert color="orange">{closed}</Alert>}<IsolatedSteps c={c} /></Stack>;
  return (
    <Stack gap="sm">
      {closed && <Alert color="orange">{closed}</Alert>}
      {far && <Alert color="orange">{t('connect.isntOnTheGatewaysOwn', { ip: c.ip, own: lan.own, ip2: lan.ip })}</Alert>}
      {tunnel && (off || only || far) ? null : off ? <Text size="sm">{t('connect.theGatewayIsOffFor')}</Text> : only && <Text size="sm">{t('connect.thisClientHasNoIp')}</Text>}
      {tunnel && (off || only || far) ? (
        <Tabs defaultValue={proxy && (login || !c.ways.includes('wireguard')) ? 'proxy' : 'wireguard'} keepMounted={false}>
          <Tabs.List>{proxy && <Tabs.Tab value="proxy">{t('connect.proxy')}</Tabs.Tab>}<Tabs.Tab value="wireguard">{t('tabs.wireguard')}</Tabs.Tab></Tabs.List>
          {proxy && <Tabs.Panel value="proxy" pt="sm"><ProxySteps c={c} login={login} /></Tabs.Panel>}
          <Tabs.Panel value="wireguard" pt="sm"><DeviceCode c={c} /></Tabs.Panel>
        </Tabs>
      ) : off || only || far ? <ProxySteps c={c} login={login} /> : !lan ? <Text size="sm">{t('connect.theGatewaysAddressIsntKnown')}</Text> : (
        <>
          <Text size="sm">{already ? t('connect.thisDeviceAlreadyUsesThe') : `${t('connect.toSendEverythingThroughThe')}${proxy ? ` ${t('connect.forOneAppOnly')}` : ''}`}</Text>
          <Tabs defaultValue="windows" keepMounted={false}>
            <Tabs.List style={{ overflowX: 'auto', overflowY: 'hidden', flexWrap: 'nowrap' }}>{steps(c).map((d) => <Tabs.Tab key={d.id} value={d.id} style={{ flexShrink: 0 }}>{d.label}</Tabs.Tab>)}<Tabs.Tab value="proxmox" style={{ flexShrink: 0 }}>{t('connect.proxmox')}</Tabs.Tab>{tunnel && <Tabs.Tab value="wireguard" style={{ flexShrink: 0 }}>{t('tabs.wireguard')}</Tabs.Tab>}{proxy && <Tabs.Tab value="proxy" style={{ flexShrink: 0 }}>{t('connect.proxy')}</Tabs.Tab>}</Tabs.List>
            {steps(c).map((d) => (
              <Tabs.Panel key={d.id} value={d.id} pt="sm">
                <Stack gap="sm">
                  <Stack gap={6}>
                    <Line label={t('common.ipAddress')}>{c?.ip ? <Copy value={c.ip} label={t('connect.theIpAddress')} /> : t('connect.aFreeOneInThat', { own: lan.own })}</Line>
                    {d.id !== 'android' && <Line label={t('connect.subnetMask')}><Copy value={maskOf(bits)} label={t('connect.theSubnetMask')} /></Line>}
                    {(d.id === 'android' || d.id === 'tv') && <Line label={t('connect.prefixLength')}><Copy value={String(bits)} label={t('connect.thePrefixLength')} /></Line>}
                    <Line label={t('common.gateway')}><Copy value={lan.ip} label={t('common.theGatewayAddress')} /></Line>
                    <Line label={t('common.dnsServer')}><Copy value={lan.ip} label={t('common.theDnsAddress')} /></Line>
                  </Stack>
                  {d.id === 'windows' && <SegmentedControl value={how} onChange={setHow} data={[{ value: 'commands', label: t('connect.withCommands') }, { value: 'settings', label: t('connect.inTheSettings') }]} />}
                  {d.id === 'linux' || (d.id === 'windows' && how === 'commands') ? <Commands kind={d.id} c={c} ip={ip} setIp={setIp} /> : <List type="ordered" size="sm" spacing="xs">{d.list.map((x, i) => <List.Item key={x}>{x}{i === 0 && d.brands && <List size="sm" listStyleType="disc" withPadding mt={4}>{d.brands.map((b) => <List.Item key={b}>{b}</List.Item>)}</List>}</List.Item>)}</List>}
                  {d.note.map((x) => <Text key={x} size="sm" c="dimmed">{x}</Text>)}
                </Stack>
              </Tabs.Panel>
            ))}
            <Tabs.Panel value="proxmox" pt="sm"><Commands kind="proxmox" c={c} ip={ip} setIp={setIp} /></Tabs.Panel>
            {tunnel && <Tabs.Panel value="wireguard" pt="sm"><DeviceCode c={c} /></Tabs.Panel>}
            <Tabs.Panel value="proxy" pt="sm"><ProxySteps c={c} login={login} /></Tabs.Panel>
          </Tabs>
          {login && proxiesOf(s.settings, c).length > 0 && <Text size="sm">{t('connect.theLoginForTheProxy')}</Text>}
        </>
      )}
      {!c && <Text size="sm">{t('connect.theDeviceAlsoHasTo')}</Text>}
      {s.state === 'connected' && s.publicIp && <Text size="sm">{t('connect.toCheckItOpenA', { publicIp: s.publicIp })}</Text>}
    </Stack>
  );
}

export function ConnectWindow({ children }: { children: ReactNode }) {
  const s = useStatus(), [ask, setAsk] = useState<Ask | null>(null), full = useMediaQuery('(max-width: 48em)');
  const c = s.clients.find((x) => x.id === ask?.id), close = () => setAsk(null);
  return (
    <Ctx.Provider value={setAsk}>
      {children}
      <Modal opened={!!ask} onClose={close} title={c ? t('connect.connect', { name: c.name }) : t('common.connectADevice')} size="lg" fullScreen={full} centered zIndex={800} closeOnClickOutside={!ask?.login} closeButtonProps={{ 'aria-label': t('common.close') }}>
        {ask && (ask.id && !c ? <Text size="sm">{t('common.thisClientHasBeenDeleted')}</Text> : <Steps c={c} login={ask.login} already={ask.already} />)}
        <Group justify="flex-end" mt="md"><Button onClick={close}>{t('common.done')}</Button></Group>
      </Modal>
    </Ctx.Provider>
  );
}
