import { IconActivity, IconBell, IconChartBar, IconDevices, IconHelpCircle, IconLayoutDashboard, IconServerCog, IconSettings, IconShieldCheck, IconWorld } from '@tabler/icons-react';
import type { ComponentType } from 'react';
import { Activity } from '../pages/Activity';
import { Alerts } from '../pages/Alerts';
import { Logins } from '../pages/Logins';
import { Leaks, Schedule, Speeds } from '../pages/Checks';
import { Providers } from '../pages/Providers';
import { Clients } from '../pages/Clients';
import { Dashboard } from '../pages/Dashboard';
import { Dns, Network, Password, Proxy, Sso, Statistics } from '../pages/Settings';
import { Ports } from '../pages/Ports';
import { StatsClients, StatsNames, StatsOverview, StatsVpns } from '../pages/Statistics';
import { Switching } from '../pages/Switching';
import { System } from '../pages/System';
import { Backup } from '../pages/Backup';
import { Updates } from '../pages/Updates';
import { Vpns } from '../pages/Vpns';
import { HelpTopics } from './Help';

export interface Tab { id: string; label: string; render: ComponentType }
export interface Page { id: string; label: string; icon: ComponentType<{ size?: number }>; render?: ComponentType; tabs?: Tab[] }
export interface PageGroup { id: string; label?: string; pages: Page[] }

/** Sidebar, tabs, breadcrumbs and search are all built from this. */
export const tree: PageGroup[] = [
  { id: 'daily', pages: [
    { id: 'dashboard', label: 'Dashboard', icon: IconLayoutDashboard, render: Dashboard },
    { id: 'vpns', label: 'VPNs', icon: IconWorld, tabs: [{ id: 'list', label: 'List', render: Vpns }, { id: 'logins', label: 'Saved logins', render: Logins }, { id: 'back', label: 'Switching', render: Switching }] },
    { id: 'clients', label: 'Clients', icon: IconDevices, render: Clients },
    { id: 'statistics', label: 'Statistics', icon: IconChartBar, tabs: [{ id: 'overview', label: 'Overview', render: StatsOverview }, { id: 'vpns', label: 'VPNs', render: StatsVpns }, { id: 'clients', label: 'Clients', render: StatsClients }, { id: 'names', label: 'Hostnames', render: StatsNames }] },
    { id: 'checks', label: 'Checks', icon: IconShieldCheck, tabs: [{ id: 'leaks', label: 'Leak tests', render: Leaks }, { id: 'speeds', label: 'Speed tests', render: Speeds }, { id: 'providers', label: 'Speed test providers', render: Providers }, { id: 'schedule', label: 'Schedule', render: Schedule }] },
  ] },
  { id: 'gateway', label: 'Gateway', pages: [
    { id: 'activity', label: 'Activity', icon: IconActivity, render: Activity },
    { id: 'alerts', label: 'Alerts', icon: IconBell, render: Alerts },
    { id: 'system', label: 'System', icon: IconServerCog, tabs: [{ id: 'status', label: 'Status', render: System }, { id: 'updates', label: 'Updates', render: Updates }, { id: 'backup', label: 'Backups', render: Backup }] },
    { id: 'settings', label: 'Settings', icon: IconSettings, tabs: [
      { id: 'network', label: 'Network', render: Network }, { id: 'dns', label: 'DNS', render: Dns }, { id: 'proxy', label: 'SOCKS5 proxy', render: Proxy },
      { id: 'ports', label: 'Port forwarding', render: Ports }, { id: 'statistics', label: 'Statistics', render: Statistics }, { id: 'sso', label: 'Single sign-on', render: Sso }, { id: 'password', label: 'Password', render: Password }] },
    { id: 'help', label: 'Help', icon: IconHelpCircle, render: HelpTopics },
  ] },
];
export const pageById = (id: string) => tree.flatMap((g) => g.pages).find((p) => p.id === id);
