import { Stack } from '@mantine/core';
import { useStatus } from '../app/api';
import { mbps } from '../app/format';
import { Line, Two } from '../kit/parts';
import { t } from '../i18n';
import { together } from './Groups';
import { Section } from './Statistics';

/** The groups that use several VPNs at once: what those carry now, and how connections are shared. */
export function Pools() {
  const s = useStatus();
  return s.groups.filter((g) => g.pool.length).map((g) => (
    <Section key={g.id} title={t('statistics.severalAtOnce', { name: g.name, speed: together(g.pool) })} text={t('statistics.whatItsVpnsCarry')}>
      <Stack gap={6}>{g.pool.map((x) => <Line key={x.id} label={s.profiles.find((p) => p.id === x.id)?.name ?? '…'}><Two sub={t('statistics.ofNewConnections', { share: x.share })}>{mbps(x.rate)}</Two></Line>)}</Stack>
    </Section>
  ));
}
