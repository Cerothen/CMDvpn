import { Badge } from '@mantine/core';
import type { Status } from './api';

const WORDS = {
  connected: ['Connected', 'green'], connecting: ['Connecting', 'yellow'], down: ['VPN down', 'red'], stopped: ['VPN off', 'gray'],
} as const;
export const StateBadge = ({ s, size = 'sm' }: { s: Status; size?: string }) => <Badge variant="light" size={size} tt="none" color={WORDS[s.state][1]} style={{ flexShrink: 0 }}>{WORDS[s.state][0]}</Badge>;

/** What the state means for the devices behind the gateway. */
export function stateText(s: Status) {
  if (s.state === 'connected') return 'Client traffic goes through the VPN.';
  if (s.state === 'connecting') return 'Clients are blocked until the VPN is up.';
  if (s.state === 'down') { const wait = Math.ceil((s.retryAt - Date.now()) / 1000); return `Clients are blocked. ${s.error}${wait > 0 ? `. Next try in ${wait} seconds.` : '.'}`; }
  return s.profiles.length ? 'Clients have no internet until you connect.' : 'Add a VPN to get started.';
}
