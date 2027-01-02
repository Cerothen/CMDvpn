import { Badge } from '@mantine/core';
import type { Status } from './api';
import { time } from './format';
import { t } from '../i18n';
import { say } from './gateway';

const WORDS = () => ({
  connected: [t('common.connected'), 'green'], connecting: [t('common.connecting'), 'yellow'], down: [t('state.vpnDown'), 'red'], stopped: [t('state.vpnOff'), 'gray'],
}) as const;
export const StateBadge = ({ s, size = 'sm' }: { s: Status; size?: string }) => <Badge variant="light" size={size} tt="none" color={WORDS()[s.state][1]} style={{ flexShrink: 0 }}>{WORDS()[s.state][0]}</Badge>;

/** How the VPN of the default is chosen: by the group it uses, or else by the settings. */
export const ruleOf = (s: Status) => s.groups.find((g) => g.id === s.settings.use) ?? s.settings;
/** Whether the default or any group is in this kind of order. One that uses several at once goes by the order of its list too. */
export const ordered = (s: Status, order: 'best' | 'mine') => [ruleOf(s), ...s.groups].some((x) => (x.order === 'best') === (order === 'best'));

/** When the gateway goes back to a VPN higher in the list. */
export function backText(b: NonNullable<Status['failback']>) {
  const at = b.at > Date.now() ? time(b.at) : t('state.shortly');
  if (b.state === 'manual') return t('state.itStaysHereBecauseYou', { name: b.name });
  if (b.state === 'picked') return t('state.itStaysHereBecauseYou2');
  if (b.state === 'quiet') return b.at > Date.now() ? t('state.worksAgainItSwitchesBack', { name: b.name, at }) : t('state.worksAgainItSwitchesBack2', { name: b.name });
  if (b.state === 'daily') return t('state.itTriesToGoBack', { name: b.name, at });
  if (b.state === 'steady') return t('state.worksAgainIfThatLasts', { name: b.name, at });
  return t('state.doesntWorkYetItIs', { name: b.name, at });
}

export const spareText = (x: NonNullable<Status['spare']>) => x.state === 'ready' ? t('state.ready', { name: x.name }) : x.state === 'connecting' ? t('state.connecting', { name: x.name }) : t('common.none');

/** What the state means for the devices behind the gateway. */
export function stateText(s: Status) {
  if (!s.enabled) return t('state.everyTunnelIsClosedSo');
  if (s.state === 'connected') return t('state.clientTrafficGoesThroughThe');
  if (s.state === 'connecting') return t('state.clientsAreBlockedUntilThe');
  if (s.state === 'down') { const wait = Math.ceil((s.retryAt - Date.now()) / 1000); return [t('state.clientsAreBlocked', { error: say(s.error) }), wait > 0 ? t('state.nextTryInSeconds', { wait }) : ''].join(' '); }
  if (s.profiles.length && s.profiles.every((p) => !p.enabled)) return t('state.everyVpnIsSwitchedOff');
  const on = s.profiles.filter((p) => p.enabled);
  if (on.length && on.every((p) => p.quota?.full)) return t('state.everyVpnHasReachedIts', { x: time(Math.min(...on.map((p) => p.quota!.to))) });
  return s.profiles.length ? t('state.clientsHaveNoInternetUntil') : t('state.addAVpnToGet');
}
