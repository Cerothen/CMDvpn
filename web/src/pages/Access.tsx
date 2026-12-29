import { ActionIcon, Button, Chip, Group, Stack, Switch, Text, TextInput } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import type { Client, Hours } from '../app/api';
import { time, weekday } from '../app/format';
import { info } from '../help/help';
import { t } from '../i18n';
import { Option } from '../kit/Option';

const HOUR = 3_600_000;
export const LONGER = (): [number, string][] => [[HOUR, t('access.n1Hour')], [4 * HOUR, t('access.n4Hours')], [24 * HOUR, t('access.n1Day')], [7 * 24 * HOUR, t('access.n1Week')]];
const DAYS = [1, 2, 3, 4, 5, 6, 0];
const START: Hours = { days: [1, 2, 3, 4, 5, 6, 0], from: '08:00', to: '22:00' };

/** The line under a client's name, or nothing if it simply has access or not. */
export function accessText(c: Client) {
  const { why, next } = c.access;
  if (why === 'ended') return t('access.accessEnded', { until: time(c.until) });
  if (why === 'data') return next ? t('access.dataLimitReachedAccessOpens', { next: time(next) }) : t('common.dataLimitReached');
  if (why === 'hours') return next ? t('access.accessOpens', { next: time(next) }) : t('common.outsideItsHours');
  return why === '' && next ? t('access.accessUntil', { next: time(next) }) : undefined;
}

// The browser's own field for a date and time works in local time without a zone.
const toField = (t: number) => { if (!t) return ''; const d = new Date(t); return new Date(t - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const nextMinute = (t: number) => Math.ceil(t / 60_000) * 60_000;

export function AccessFields({ until, hours, set, errors, zone }: { until: number; hours: Hours[]; set: (x: { until?: number; hours?: Hours[] }) => void; errors: Partial<Record<string, string>>; zone: string }) {
  const put = (i: number, x: Partial<Hours>) => set({ hours: hours.map((h, j) => (j === i ? { ...h, ...x } : h)) });
  return (
    <Stack gap="xs">
      <Option id="until"><TextInput {...info(t('access.accessEnds'), t('about.until'))} type="datetime-local" value={toField(until)} error={errors.until} onChange={(e) => { const at = new Date(e.currentTarget.value).getTime(); set({ until: Number.isNaN(at) ? 0 : at }); }} /></Option>
      <Group gap="xs">
        {LONGER().map(([ms, label]) => <Button key={ms} size="compact-xs" variant="default" onClick={() => set({ until: nextMinute(Date.now() + ms) })}>{t('access.in', { label })}</Button>)}
        <Button size="compact-xs" variant="default" disabled={!until} onClick={() => set({ until: 0 })}>{t('common.noEnd')}</Button>
      </Group>
      <Option id="hours"><Switch {...info(t('access.onlyAtCertainHours'), t('about.hours'))} checked={hours.length > 0} onChange={(e) => set({ hours: e.currentTarget.checked ? [START] : [] })} /></Option>
      {hours.map((h, i) => (
        <Stack key={i} gap={6}>
          <Chip.Group multiple value={h.days.map(String)} onChange={(v) => put(i, { days: v.map(Number).sort() })}>
            <Group gap={4}>{DAYS.map((d) => <Chip key={d} size="xs" value={String(d)}>{weekday(d)}</Chip>)}</Group>
          </Chip.Group>
          <Group gap="xs" wrap="nowrap">
            <TextInput type="time" size="xs" aria-label={t('common.from')} value={h.from} onChange={(e) => put(i, { from: e.currentTarget.value.slice(0, 5) })} />
            <Text size="sm">{t('access.to')}</Text>
            <TextInput type="time" size="xs" aria-label={t('common.to')} value={h.to} onChange={(e) => put(i, { to: e.currentTarget.value.slice(0, 5) })} />
            <Text size="xs" c="dimmed" style={{ flex: 1 }}>{h.from && h.to && h.to <= h.from ? t('access.theNextDay') : ''}</Text>
            <ActionIcon variant="subtle" color="gray" aria-label={t('access.removeTheseHours')} onClick={() => set({ hours: hours.filter((_, j) => j !== i) })}><IconTrash size={16} /></ActionIcon>
          </Group>
        </Stack>
      ))}
      {hours.length > 0 && <Group justify="space-between"><Button size="compact-xs" variant="light" leftSection={<IconPlus size={14} />} disabled={hours.length >= 14} onClick={() => set({ hours: [...hours, START] })}>{t('access.moreHours')}</Button>{zone && <Text size="xs" c="dimmed">{t('access.timeZone', { zone })}</Text>}</Group>}
      {errors.hours && <Text size="xs" c="red">{errors.hours}</Text>}
    </Stack>
  );
}
