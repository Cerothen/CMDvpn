import { IconActivity, IconDevices, IconHelpCircle, IconLayoutDashboard, IconServerCog, IconSettings, IconShieldCheck, IconWorld } from '@tabler/icons-react';
import type { ComponentType } from 'react';
import { Activity } from '../pages/Activity';
import { Leaks, Schedule, Speeds } from '../pages/Checks';
import { Clients } from '../pages/Clients';
import { Dashboard } from '../pages/Dashboard';
import { Dns, Network, Password, Proxy, Sso } from '../pages/Settings';
import { Ports } from '../pages/Ports';
import { System } from '../pages/System';
import { Vpns } from '../pages/Vpns';
import { HelpTopics } from './Help';

export interface Tab { id: string; label: string; render: ComponentType }
export interface Page { id: string; label: string; icon: ComponentType<{ size?: number }>; render?: ComponentType; tabs?: Tab[] }
export interface PageGroup { id: string; label?: string; pages: Page[] }

/** Sidebar, tabs, breadcrumbs and search are all built from this. */
export const tree: PageGroup[] = [
  { id: 'daily', pages: [
    { id: 'dashboard', label: 'Dashboard', icon: IconLayoutDashboard, render: Dashboard },
    { id: 'vpns', label: 'VPNs', icon: IconWorld, render: Vpns },
    { id: 'clients', label: 'Clients', icon: IconDevices, render: Clients },
    { id: 'checks', label: 'Checks', icon: IconShieldCheck, tabs: [{ id: 'leaks', label: 'Leak tests', render: Leaks }, { id: 'speeds', label: 'Speed tests', render: Speeds }, { id: 'schedule', label: 'Schedule', render: Schedule }] },
  ] },
  { id: 'gateway', label: 'Gateway', pages: [
    { id: 'activity', label: 'Activity', icon: IconActivity, render: Activity },
    { id: 'system', label: 'System', icon: IconServerCog, render: System },
    { id: 'settings', label: 'Settings', icon: IconSettings, tabs: [
      { id: 'network', label: 'Network', render: Network }, { id: 'dns', label: 'DNS', render: Dns }, { id: 'proxy', label: 'SOCKS5 proxy', render: Proxy },
      { id: 'ports', label: 'Port forwarding', render: Ports }, { id: 'sso', label: 'Single sign-on', render: Sso }, { id: 'password', label: 'Password', render: Password }] },
    { id: 'help', label: 'Help', icon: IconHelpCircle, render: HelpTopics },
  ] },
];
export const pageById = (id: string) => tree.flatMap((g) => g.pages).find((p) => p.id === id);
