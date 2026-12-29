import { useMediaQuery } from '@mantine/hooks';
import { Box, Group, Stack, Text, Tooltip } from '@mantine/core';
import { t } from '../i18n';

export interface Series { key: string; name: string; color: string }
export interface Bar { label: string; /** Longer, for the hint. */ title?: string; parts: Record<string, number> }
const HEIGHT = 160;

/** The next round number in steps people read easily. */
function top(max: number) {
  if (max <= 0) return 1;
  const e = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 6, 8, 10].map((x) => x * e).find((x) => x >= max)!;
}
const Key = ({ color }: { color: string }) => <span style={{ width: 10, height: 10, borderRadius: 3, background: color, flexShrink: 0, display: 'inline-block' }} />;

/** Columns over time, stacked when there is more than one series. Each column says its numbers on hover and on focus. */
export function Columns({ bars, series, format, label }: { bars: Bar[]; series: Series[]; format: (n: number) => string; label: string }) {
  const sum = (b: Bar) => series.reduce((n, s) => n + (b.parts[s.key] ?? 0), 0), max = top(Math.max(0, ...bars.map(sum)));
  const used = series.filter((s) => bars.some((b) => b.parts[s.key])), every = Math.ceil(bars.length / (useMediaQuery('(max-width: 48em)') ? 4 : 7)), empty = !used.length;
  return (
    <div role="group" aria-label={label}>
      {used.length > 1 && <Group gap="md" mb="sm">{used.map((s) => <Group key={s.key} gap={6} wrap="nowrap"><Key color={s.color} /><Text size="xs">{s.name}</Text></Group>)}</Group>}
      <Group gap="xs" wrap="nowrap" align="stretch">
        <Stack justify="space-between" gap={0} miw={48} style={{ flexShrink: 0, margin: '-8px 0', height: HEIGHT + 16 }}>{[max, max / 2, 0].map((n) => <Text key={n} size="xs" c="dimmed" ta="right" lh="16px">{empty && n ? '' : format(n)}</Text>)}</Stack>
        <Box pos="relative" h={HEIGHT} style={{ flex: 1, minWidth: 0 }}>
          {[0, 50, 100].map((y) => <Box key={y} pos="absolute" left={0} right={0} style={{ top: `${y}%`, borderTop: '1px solid var(--mantine-color-default-border)', opacity: y === 100 ? 1 : .5 }} />)}
          {empty && <Text size="sm" c="dimmed" ta="center" pos="absolute" left={0} right={0} top="38%">{t('chart.nothingInThisPeriodYet')}</Text>}
          <div style={{ position: 'absolute', inset: 0, display: 'flex', gap: bars.length > 60 ? 0 : 2 }}>
            {bars.map((b, i) => {
              const total = sum(b), parts = series.filter((s) => b.parts[s.key]);
              return (
                <Tooltip key={i} withArrow events={{ hover: true, focus: true, touch: true }} label={<Stack gap={2}><Text size="xs" fw={600}>{b.title ?? b.label}</Text>{parts.map((s) => <Group key={s.key} gap={6} wrap="nowrap"><Key color={s.color} /><Text size="xs">{used.length > 1 ? `${s.name}: ` : ''}{format(b.parts[s.key])}</Text></Group>)}{parts.length > 1 && <Text size="xs">{t('chart.together', { total: format(total) })}</Text>}{!total && <Text size="xs">{t('chart.nothing')}</Text>}</Stack>}>
                  <div tabIndex={total ? 0 : -1} aria-label={`${b.title ?? b.label}: ${format(total)}`} style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}>
                    <div style={{ width: '100%', maxWidth: 24, height: `${total / max * 100}%`, minHeight: total ? 2 : 0, display: 'flex', flexDirection: 'column-reverse', gap: total / max > .05 ? 2 : 0, borderRadius: '4px 4px 0 0', overflow: 'hidden' }}>
                      {parts.map((s) => <div key={s.key} style={{ flex: `${b.parts[s.key]} 0 0`, background: s.color }} />)}
                    </div>
                  </div>
                </Tooltip>
              );
            })}
          </div>
        </Box>
      </Group>
      <Group gap="xs" wrap="nowrap" mt={6}><Box miw={48} /><div style={{ flex: 1, minWidth: 0, display: 'flex' }}>{bars.map((b, i) => <div key={i} style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: i === bars.length - 1 && bars.length > 14 ? 'flex-end' : 'center' }}>{(bars.length - 1 - i) % every === 0 && <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>{b.label}</Text>}</div>)}</div></Group>
    </div>
  );
}
