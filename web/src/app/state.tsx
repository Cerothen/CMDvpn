import { Badge } from '@mantine/core';
import type { Status } from './api';
import { time } from './format';

const WORDS = {
  connected: ['Connected', 'green'], connecting: ['Connecting', 'yellow'], down: ['VPN down', 'red'], stopped: ['VPN off', 'gray'],
} as const;
export const StateBadge = ({ s, size = 'sm' }: { s: Status; size?: string }) => <Badge variant="light" size={size} tt="none" color={WORDS[s.state][1]} style={{ flexShrink: 0 }}>{WORDS[s.state][0]}</Badge>;

/** When the gateway goes back to a VPN higher in the list. */
export function backText(b: NonNullable<Status['failback']>) {
  const at = b.at > Date.now() ? time(b.at) : 'shortly';
  if (b.state === 'manual') return `It stays here because you picked it, although "${b.name}" is higher in the list.`;
  if (b.state === 'picked') return 'It stays here because you picked it.';
  if (b.state === 'quiet') return `"${b.name}" works again. It switches back at a quiet moment${b.at > Date.now() ? `, or at the latest: ${at}` : ''}.`;
  if (b.state === 'daily') return `It tries to go back to "${b.name}": ${at}.`;
  if (b.state === 'steady') return `"${b.name}" works again. If that lasts, it switches back: ${at}.`;
  return `"${b.name}" doesn't work yet. It is tried again: ${at}.`;
}

export const spareText = (x: NonNullable<Status['spare']>) => x.state === 'ready' ? `${x.name}, ready` : x.state === 'connecting' ? `${x.name}, connecting` : 'None';

/** What the state means for the devices behind the gateway. */
export function stateText(s: Status) {
  if (!s.enabled) return 'Every tunnel is closed, so clients have no internet. Nothing connects until you switch this on.';
  if (s.state === 'connected') return 'Client traffic goes through the VPN.';
  if (s.state === 'connecting') return 'Clients are blocked until the VPN is up.';
  if (s.state === 'down') { const wait = Math.ceil((s.retryAt - Date.now()) / 1000); return `Clients are blocked. ${s.error}${wait > 0 ? `. Next try in ${wait} seconds.` : '.'}`; }
  if (s.profiles.length && s.profiles.every((p) => !p.enabled)) return 'Every VPN is switched off, so clients have no internet.';
  const on = s.profiles.filter((p) => p.enabled);
  if (on.length && on.every((p) => p.quota?.full)) return `Every VPN has reached its data limit. Clients are blocked until a new period starts: ${time(Math.min(...on.map((p) => p.quota!.to)))}.`;
  return s.profiles.length ? 'Clients have no internet until a VPN is connected.' : 'Add a VPN to get started.';
}
