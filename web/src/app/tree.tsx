import { IconActivity, IconAdjustmentsHorizontal, IconBell, IconChartBar, IconDevices, IconHelpCircle, IconLayoutDashboard, IconServerCog, IconSettings, IconShieldCheck, IconSitemap, IconWorld } from '@tabler/icons-react';
import type { ComponentType } from 'react';
import { tk } from '../i18n';
import { Activity, Log } from '../pages/Activity';
import { Alerts } from '../pages/Alerts';
import { Logins } from '../pages/Logins';
import { Leaks, Schedule, Speeds } from '../pages/Checks';
import { Reach } from '../pages/Reach';
import { Providers } from '../pages/Providers';
import { Clients } from '../pages/Clients';
import { Dashboard } from '../pages/Dashboard';
import { Dns, Network, Password, Proxy, Sso, Statistics } from '../pages/Settings';
import { Groups } from '../pages/Groups';
import { Map } from '../pages/Map';
import { Ports } from '../pages/Ports';
import { StatsClients, StatsNames, StatsOverview, StatsVpns } from '../pages/Statistics';
import { Switching } from '../pages/Switching';
import { System } from '../pages/System';
import { Backup } from '../pages/Backup';
import { Updates } from '../pages/Updates';
import { Vpns } from '../pages/Vpns';
import { WireGuard } from '../pages/WireGuard';
import { Personal } from '../pages/Personal';
import { api, refresh, signOut, type Status } from './api';
import type { Kind } from './items';
import { ordered, ruleOf } from './state';

/** One setting or field; `<Option id>` marks its place. `about` is its explanation, which Ctrl+K searches too. `when`: only while it is on the page. */
export interface Opt { id: string; label: string; about?: string; when?: (s: Status) => boolean }
export interface Tab { id: string; label: string; render: ComponentType; options?: Opt[] }
export interface Page { id: string; label: string; icon: ComponentType<{ size?: number }>; render?: ComponentType; tabs?: Tab[]; options?: Opt[] }
export interface PageGroup { id: string; label?: string; pages: Page[] }

const best = (s: Status) => ordered(s, 'best'), mine = (s: Status) => ordered(s, 'mine'), own = (s: Status) => !s.settings.use, goesBack = (s: Status) => mine(s) && s.settings.failback.mode !== 'off';

/** The map of the whole interface. Sidebar, tabs, breadcrumbs and Ctrl+K are made from it: what isn't here can't be found. Labels are keys of the catalogues. */
export const tree: PageGroup[] = [
  { id: 'daily', pages: [
    { id: 'dashboard', label: tk('nav.dashboard'), icon: IconLayoutDashboard, render: Dashboard },
    { id: 'statistics', label: tk('nav.statistics'), icon: IconChartBar, tabs: [{ id: 'overview', label: tk('tabs.overview'), render: StatsOverview }, { id: 'vpns', label: tk('tabs.vpns'), render: StatsVpns }, { id: 'clients', label: tk('tabs.clients'), render: StatsClients }, { id: 'names', label: tk('tabs.names'), render: StatsNames }] },
    { id: 'map', label: tk('nav.map'), icon: IconSitemap, render: Map },
  ] },
  { id: 'connections', label: tk('nav.connections'), pages: [
    { id: 'vpns', label: tk('nav.vpns'), icon: IconWorld, tabs: [{ id: 'list', label: tk('tabs.list'), render: Vpns, options: [
      { id: 'allVpns', label: tk('vpns.allVpns') }, { id: 'use', label: tk('groups.vpnsOfTheDefault'), about: tk('about.use') }, { id: 'order', label: tk('vpns.whichVpnToUse'), when: own }, { id: 'spare', label: tk('vpns.keepTheNextVpnConnected'), about: tk('about.spare') }] }, { id: 'groups', label: tk('tabs.groups'), render: Groups }, { id: 'logins', label: tk('tabs.logins'), render: Logins }, { id: 'back', label: tk('tabs.switching'), render: Switching, options: [
      { id: 'slower', label: tk('switching.switchIfSlowerBy'), about: tk('about.slower'), when: best }, { id: 'delay', label: tk('switching.testAgainAfter'), about: tk('about.delay'), when: best }, { id: 'goBack', label: tk('switching.goBackUpTheList'), when: mine }, { id: 'backAfter', label: tk('switching.itMustWorkFor'), about: tk('about.backAfter'), when: (s) => mine(s) && s.settings.failback.mode === 'stable' }, { id: 'backEvery', label: tk('switching.tryItEvery'), about: tk('about.backEvery'), when: goesBack }, { id: 'backWait', label: tk('switching.waitForAQuietMoment'), about: tk('about.backWait'), when: goesBack }, { id: 'backTo', label: tk('switching.goBackTo'), when: goesBack }, { id: 'manual', label: tk('switching.alsoLeaveAVpnI'), when: (s) => ruleOf(s).order === 'best' || goesBack(s) }, { id: 'maxVpns', label: tk('switching.limitHowMany'), about: tk('about.maxVpns') }] }] },
    { id: 'clients', label: tk('nav.clients'), icon: IconDevices, render: Clients, options: [
      { id: 'autoApprove', label: tk('clients.approveNewDevicesAutomatically2') }] },
  ] },
  { id: 'gateway', label: tk('nav.gateway'), pages: [
    { id: 'activity', label: tk('nav.activity'), icon: IconActivity, tabs: [{ id: 'list', label: tk('tabs.activity'), render: Activity }, { id: 'log', label: tk('tabs.log'), render: Log }] },
    { id: 'alerts', label: tk('nav.alerts'), icon: IconBell, render: Alerts },
    { id: 'checks', label: tk('nav.checks'), icon: IconShieldCheck, tabs: [{ id: 'leaks', label: tk('tabs.leaks'), render: Leaks }, { id: 'speeds', label: tk('tabs.speeds'), render: Speeds }, { id: 'providers', label: tk('tabs.providers'), render: Providers }, { id: 'reach', label: tk('tabs.reach'), render: Reach }, { id: 'schedule', label: tk('tabs.schedule'), render: Schedule, options: [
      { id: 'leakEvery', label: tk('checks.leakCheckEvery'), about: tk('about.leakEvery') }, { id: 'leakWatch', label: tk('checks.leakWatchEvery'), about: tk('about.leakWatch') }, { id: 'speedMode', label: tk('common.speedTests'), about: tk('about.speedEvery') }, { id: 'pingEvery', label: tk('reach.pingConnectedEvery'), about: tk('about.pingEvery') }, { id: 'pingOthers', label: tk('reach.pingTheOthersEvery'), about: tk('about.pingOthers') }, { id: 'timezone', label: tk('checks.timeZone'), about: tk('about.timezone') }] }] },
    { id: 'settings', label: tk('nav.settings'), icon: IconSettings, tabs: [
      { id: 'network', label: tk('tabs.network'), render: Network, options: [
      { id: 'lanNets', label: tk('settings.otherLocalNetworks'), about: tk('about.lanNets') }, { id: 'homeIp', label: tk('settings.homePublicIpOrHostname'), about: tk('about.homeIp') }, { id: 'isoNet', label: tk('isolated.addressesForIsolated'), about: tk('about.isoNet') }] }, { id: 'dns', label: tk('tabs.dns'), render: Dns, options: [
      { id: 'dns', label: tk('settings.dnsServerThroughTheVpn'), about: tk('about.vpnDns') }, { id: 'bootstrapDns', label: tk('settings.dnsServersForFindingThe'), about: tk('about.bootDns') }, { id: 'blocklists', label: tk('lookups.blocklists') }, { id: 'blockOwn', label: tk('lookups.alsoBlock'), about: tk('about.blockOwn') }, { id: 'blockAllow', label: tk('lookups.neverBlock'), about: tk('about.blockAllow') }] }, { id: 'proxy', label: tk('tabs.proxy'), render: Proxy, options: [
      { id: 'socksOn', label: tk('settings.socks5On') }, { id: 'proxyPort', label: tk('settings.socks5Port'), about: tk('about.proxyPort') }, { id: 'httpOn', label: tk('settings.httpOn'), about: tk('about.httpProxy') }, { id: 'httpPort', label: tk('settings.httpPort'), about: tk('about.proxyPort') }, { id: 'pacOn', label: tk('settings.pacOn'), about: tk('about.pac') }, { id: 'pacSites', label: tk('settings.websites'), about: tk('about.pacSites'), when: (s) => s.settings.pac.enabled }] },
      { id: 'wireguard', label: tk('tabs.wireguard'), render: WireGuard, options: [
      { id: 'wgOn', label: tk('wireguard.on') }, { id: 'wgAway', label: tk('wireguard.away') }, { id: 'wgPort', label: tk('wireguard.port'), about: tk('about.wgPort') }, { id: 'wgHost', label: tk('wireguard.host'), about: tk('about.wgHost') }] },
      { id: 'ports', label: tk('tabs.ports'), render: Ports }, { id: 'statistics', label: tk('tabs.statistics'), render: Statistics, options: [
      { id: 'countNames', label: tk('settings.countTheHostnamesClientsLook') }, { id: 'keepNames', label: tk('settings.keepHostnamesFor'), about: tk('about.keepNames') }, { id: 'keep', label: tk('settings.keepTheRestFor'), about: tk('about.keep') }, { id: 'keepActivity', label: tk('settings.keepActivityFor'), about: tk('about.keepActivity') }, { id: 'keepLog', label: tk('settings.keepLogFor'), about: tk('about.keepLog') }, { id: 'deleteStatistics', label: tk('settings.deleteAllStatistics2') }] }] },
  ] },
  { id: 'application', label: tk('nav.application'), pages: [
    { id: 'system', label: tk('nav.system'), icon: IconServerCog, tabs: [{ id: 'status', label: tk('tabs.status'), render: System }, { id: 'updates', label: tk('tabs.updates'), render: Updates, options: [
      { id: 'updateMode', label: tk('updates.whatToDo'), about: tk('about.updateMode') }, { id: 'updateEvery', label: tk('updates.checkEvery'), when: (s) => s.settings.updates.mode !== 'off' }, { id: 'preReleases', label: tk('updates.includePreReleases') }] }, { id: 'backup', label: tk('tabs.backup'), render: Backup, options: [
      { id: 'export', label: tk('backup.exportSettings') }, { id: 'import', label: tk('backup.importSettings') }] }] },
    { id: 'application', label: tk('nav.settings'), icon: IconAdjustmentsHorizontal, tabs: [
      { id: 'sso', label: tk('tabs.sso'), render: Sso, options: [
      { id: 'sso', label: tk('settings.allowSingleSignOn') }, { id: 'issuer', label: tk('settings.issuer'), about: tk('about.issuer') }, { id: 'baseUrl', label: tk('settings.thisPagesAddress'), about: tk('about.baseUrl') }, { id: 'clientId', label: tk('settings.clientId') }, { id: 'clientSecret', label: tk('settings.clientSecret') }, { id: 'users', label: tk('settings.allowedUsers'), about: tk('about.users') }, { id: 'groups', label: tk('settings.allowedGroups'), about: tk('about.groups') }, { id: 'oidcIp', label: tk('settings.providersLocalIp'), about: tk('about.oidcIp') }, { id: 'oidcCa', label: tk('settings.privateCertificate'), about: tk('about.oidcCa') }, { id: 'redirect', label: tk('settings.redirectAddressToEnterAt') }, { id: 'passwordSignIn', label: tk('settings.allowSigningInWithThe') }] }, { id: 'password', label: tk('tabs.password'), render: Password, options: [
      { id: 'webPassword', label: tk('common.changePassword') }] }, { id: 'personal', label: tk('tabs.personal'), render: Personal, options: [
      { id: 'language', label: tk('personal.language') }, { id: 'theme', label: tk('personal.theme') }] }] },
    { id: 'help', label: tk('nav.help'), icon: IconHelpCircle },
  ] },
];
/** The kinds of items that have an editor, and the fields in it. */
export const kinds: { id: Kind; options: Opt[] }[] = [
  { id: 'vpn', options: [{ id: 'name', label: tk('common.name') }, { id: 'enabled', label: tk('vpns.switchedOn'), about: tk('about.vpnOn') }, { id: 'vpnGroups', label: tk('kind.group.many'), about: tk('about.vpnGroups') }, { id: 'file', label: tk('vpns.fileContents'), about: tk('about.vpnFile') }, { id: 'login', label: tk('vpns.login'), about: tk('about.savedLogin') }, { id: 'providers', label: tk('kind.provider.many'), about: tk('about.vpnProviders') }, { id: 'limit', label: tk('limits.dataLimit'), about: tk('about.vpnLimit') }] },
  { id: 'group', options: [{ id: 'groupVpns', label: tk('kind.vpn.many') }, { id: 'order', label: tk('vpns.whichVpnToUse') }, { id: 'many', label: tk('groups.vpnsAtOnce'), about: tk('about.many') }, { id: 'sites', label: tk('groups.keepEachWebsite'), about: tk('about.sites') }, { id: 'spare', label: tk('vpns.keepTheNextVpnConnected'), about: tk('about.groupSpare') }] },
  { id: 'login', options: [{ id: 'user', label: tk('common.vpnUsername') }, { id: 'pass', label: tk('common.vpnPassword') }, { id: 'usedBy', label: tk('links.usedBy') }] },
  { id: 'client', options: [{ id: 'port', label: tk('isolated.connectsOn'), about: tk('about.clientPort') }, { id: 'vlan', label: tk('isolated.vlan'), about: tk('about.clientVlan') }, { id: 'via', label: tk('groups.vpnsItMayUse'), about: tk('about.via') }, { id: 'clientDns', label: tk('lookups.dnsOfThisClient'), about: tk('about.clientDns') }, { id: 'ip', label: tk('common.ipAddress'), about: tk('about.clientIp') }, { id: 'mac', label: tk('clients.macAddress'), about: tk('about.clientMac') }, { id: 'proxyUser', label: tk('clients.proxyUsername'), about: tk('about.proxyUser') }, { id: 'proxyPass', label: tk('clients.proxyPassword') }, { id: 'ways', label: tk('ways.waysToConnect'), about: tk('about.ways') }, { id: 'until', label: tk('access.accessEnds'), about: tk('about.until') }, { id: 'hours', label: tk('access.onlyAtCertainHours'), about: tk('about.hours') }, { id: 'limit', label: tk('limits.dataLimit'), about: tk('about.clientLimit') }, { id: 'names', label: tk('clients.countTheHostnamesItLooks') }] },
  { id: 'port', options: [{ id: 'side', label: tk('ports.from') }, { id: 'proto', label: tk('common.type') }, { id: 'client', label: tk('common.client') }, { id: 'port', label: tk('ports.portFromTheProvider'), about: tk('about.forwardPort') }, { id: 'toPort', label: tk('ports.portOnTheClient'), about: tk('about.forwardTo') }, { id: 'only', label: tk('ports.onlyFromThese'), about: tk('about.forwardOnly') }] },
  { id: 'alert', options: [{ id: 'service', label: tk('alerts.service'), about: tk('about.alertKind') }, { id: 'events', label: tk('alerts.tellMeWhen') }] },
  { id: 'provider', options: [{ id: 'kind', label: tk('common.type') }, { id: 'details', label: tk('providers.whatItDownloads') }] },
];
/** Windows that only show something, and which item they are about. */
export const views: { id: string; of: Kind; label: string }[] = [
  { id: 'vpnstats', of: 'vpn', label: tk('common.statistics') }, { id: 'clientstats', of: 'client', label: tk('common.statistics') },
];

/** What can be done from anywhere. Nothing that cuts clients off: that stays on its page, with its question. */
export interface Command { id: string; label: string; page?: [string, string?]; run?: () => Promise<unknown>; when?: (s: Status) => boolean }
const ready = (s: Status) => s.state === 'connected' && !s.tests.running;
export const commands: Command[] = [
  { id: 'leakTest', label: tk('commands.leakTest'), page: ['checks', 'leaks'], run: () => api('test', { which: ['current'] }).then(refresh), when: ready },
  { id: 'speedTest', label: tk('commands.speedTest'), page: ['checks', 'speeds'], run: () => api('speedNow').then(refresh), when: (s) => ready(s) && !s.speed.running && !s.ping.running },
  { id: 'pingTest', label: tk('commands.pingTest'), page: ['checks', 'reach'], run: () => api('pingNow').then(refresh), when: (s) => ready(s) && !s.speed.running && !s.ping.running },
  { id: 'updateCheck', label: tk('commands.updateCheck'), page: ['system', 'updates'], run: () => api('updateCheck'), when: (s) => s.state === 'connected' },
  { id: 'connect', label: tk('common.connectADevice') },
  { id: 'signOut', label: tk('shell.signOut'), run: signOut },
];

export const pageById = (id: string) => tree.flatMap((g) => g.pages).find((p) => p.id === id);
/** The heading a page is under. Two pages are called Settings, and this tells them apart. */
export const groupOf = (id: string) => tree.find((g) => g.pages.some((p) => p.id === id))?.label;
/** Tabs that moved to another page. Their old addresses still work. */
export const moved: Record<string, string> = { 'settings/sso': 'application', 'settings/password': 'application', 'settings/personal': 'application' };
