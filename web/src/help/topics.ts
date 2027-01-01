/** The article and heading for every page and tab (`page` or `page/tab`). */
export const PAGE_HELP: Record<string, string> = {
  dashboard: 'dashboard.md',
  map: 'map.md',
  'vpns/list': 'vpns.md',
  'vpns/logins': 'saved-logins.md',
  'vpns/back': 'switching.md',
  clients: 'clients.md',
  'statistics/overview': 'statistics.md',
  'statistics/vpns': 'statistics.md#vpns',
  'statistics/clients': 'statistics.md#clients',
  'statistics/names': 'statistics.md#hostnames',
  'checks/leaks': 'leak-tests.md',
  'checks/speeds': 'speed-tests.md',
  'checks/providers': 'speed-tests.md#providers',
  'checks/schedule': 'speed-tests.md#schedule',
  activity: 'activity.md',
  alerts: 'alerts.md',
  'system/status': 'system.md',
  'system/updates': 'updates.md',
  'system/backup': 'backups.md',
  'settings/network': 'network.md',
  'settings/dns': 'network.md#dns',
  'settings/proxy': 'network.md#socks5-proxy',
  'settings/ports': 'port-forwarding.md',
  'settings/statistics': 'statistics.md#what-is-kept',
  'settings/sso': 'sign-in.md#single-sign-on',
  'settings/password': 'sign-in.md#web-password',
  'settings/personal': 'personal-settings.md',
};
/** For every window by its kind. */
export const EDITOR_HELP: Record<string, string> = {
  vpn: 'vpns.md#add-a-vpn',
  vpnstats: 'statistics.md#vpns',
  login: 'saved-logins.md',
  client: 'clients.md#add-a-client',
  clientstats: 'statistics.md#clients',
  port: 'port-forwarding.md#add-a-port',
  alert: 'alerts.md#add-an-alert',
  provider: 'speed-tests.md#providers',
  leak: 'leak-tests.md#results',
};
export const pageHelp = (page: string, tab?: string) => PAGE_HELP[tab ? `${page}/${tab}` : page] ?? 'index.md';
export const editorHelp = (kind: string) => EDITOR_HELP[kind] ?? 'index.md';
