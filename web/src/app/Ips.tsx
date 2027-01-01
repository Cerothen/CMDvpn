import { Anchor, Group, Stack, Text } from '@mantine/core';
import { IconHome, IconPlayerPause, IconShieldLock } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Status } from './api';
import { t } from '../i18n';

const MOST = 3;
/** The VPNs that traffic gets through now, with their names. */
export const connectedVpns = (s: Status) => s.connected.flatMap((c) => { const p = s.profiles.find((x) => x.id === c.id); return p ? [{ ...c, name: p.name }] : []; });

function Row({ icon, name, title = name, children }: { icon: ReactNode; name: string; title?: string; children: ReactNode }) {
  return (
    <Group gap={6} wrap="nowrap" title={title}>
      {icon}<Text size="xs" truncate style={{ flex: 1 }}>{name}</Text>
      <Text size="xs" c="dimmed" component="div" style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{children}</Text>
    </Group>
  );
}

/** At the bottom of the sidebar: the public address at home, and those of the connected VPNs. */
export function PublicIps({ s, onGo }: { s: Status; onGo: () => void }) {
  const nav = useNavigate(), list = connectedVpns(s), more = list.length - MOST;
  const go = (page: string, tab?: string) => () => { onGo(); void (tab ? nav({ to: '/$page/$tab', params: { page, tab } }) : nav({ to: '/$page', params: { page } })); };
  return (
    <Stack gap={4} component="section" aria-label={t('shell.publicIps')}>
      <Row icon={<IconHome size={14} aria-hidden />} name={t('shell.home')} title={t('shell.homeIpAbout')}>
        {s.home.now || <Anchor component="button" size="xs" title={t('shell.homeIpMissing')} onClick={go('settings', 'network')}>{t('shell.notKnown')}</Anchor>}
      </Row>
      {list.slice(0, MOST).map((v) => (
        <Row key={v.id} name={v.name} title={v.spare ? `${v.name} (${t('common.hotSpare')})` : v.name} icon={v.spare ? <IconPlayerPause size={14} role="img" aria-label={t('common.hotSpare')} /> : <IconShieldLock size={14} aria-hidden />}>{v.ip || t('shell.notKnown')}</Row>
      ))}
      {more > 0 && <Anchor component="button" size="xs" ta="left" onClick={go('dashboard')}>{t('shell.more', { more })}</Anchor>}
    </Stack>
  );
}
