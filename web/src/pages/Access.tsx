import { ActionIcon, Button, Chip, Group, Stack, Switch, Text, TextInput } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import type { Client, Hours } from '../app/api';
import { time } from '../app/format';
import { info } from '../kit/parts';
import { about } from '../text';

const HOUR = 3_600_000;
export const LONGER: [number, string][] = [[HOUR, '1 hour'], [4 * HOUR, '4 hours'], [24 * HOUR, '1 day'], [7 * 24 * HOUR, '1 week']];
const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const START: Hours = { days: [1, 2, 3, 4, 5, 6, 0], from: '08:00', to: '22:00' };

/** The line under a client's name, or nothing if it simply has access or not. */
export function accessText(c: Client) {
  const { why, next } = c.access;
  if (why === 'ended') return `Access ended ${time(c.until)}`;
  if (why === 'data') return next ? `Data limit reached. Access opens ${time(next)}` : 'Data limit reached';
  if (why === 'hours') return next ? `Access opens ${time(next)}` : 'Outside its hours';
  return why === '' && next ? `Access until ${time(next)}` : undefined;
}

// The browser's own field for a date and time works in local time without a zone.
const toField = (t: number) => { if (!t) return ''; const d = new Date(t); return new Date(t - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const nextMinute = (t: number) => Math.ceil(t / 60_000) * 60_000;

export function AccessFields({ until, hours, set, errors, zone }: { until: number; hours: Hours[]; set: (x: { until?: number; hours?: Hours[] }) => void; errors: Partial<Record<string, string>>; zone: string }) {
  const put = (i: number, x: Partial<Hours>) => set({ hours: hours.map((h, j) => (j === i ? { ...h, ...x } : h)) });
  return (
    <Stack gap="xs">
      <TextInput {...info('Access ends', about.until)} type="datetime-local" value={toField(until)} error={errors.until} onChange={(e) => { const t = new Date(e.currentTarget.value).getTime(); set({ until: Number.isNaN(t) ? 0 : t }); }} />
      <Group gap="xs">
        {LONGER.map(([ms, label]) => <Button key={ms} size="compact-xs" variant="default" onClick={() => set({ until: nextMinute(Date.now() + ms) })}>In {label}</Button>)}
        <Button size="compact-xs" variant="default" disabled={!until} onClick={() => set({ until: 0 })}>No end</Button>
      </Group>
      <Switch {...info('Only at certain hours', about.hours)} checked={hours.length > 0} onChange={(e) => set({ hours: e.currentTarget.checked ? [START] : [] })} />
      {hours.map((h, i) => (
        <Stack key={i} gap={6}>
          <Chip.Group multiple value={h.days.map(String)} onChange={(v) => put(i, { days: v.map(Number).sort() })}>
            <Group gap={4}>{DAYS.map(([d, name]) => <Chip key={d} size="xs" value={String(d)}>{name}</Chip>)}</Group>
          </Chip.Group>
          <Group gap="xs" wrap="nowrap">
            <TextInput type="time" size="xs" aria-label="From" value={h.from} onChange={(e) => put(i, { from: e.currentTarget.value.slice(0, 5) })} />
            <Text size="sm">to</Text>
            <TextInput type="time" size="xs" aria-label="To" value={h.to} onChange={(e) => put(i, { to: e.currentTarget.value.slice(0, 5) })} />
            <Text size="xs" c="dimmed" style={{ flex: 1 }}>{h.from && h.to && h.to <= h.from ? 'the next day' : ''}</Text>
            <ActionIcon variant="subtle" color="gray" aria-label="Remove these hours" onClick={() => set({ hours: hours.filter((_, j) => j !== i) })}><IconTrash size={16} /></ActionIcon>
          </Group>
        </Stack>
      ))}
      {hours.length > 0 && <Group justify="space-between"><Button size="compact-xs" variant="light" leftSection={<IconPlus size={14} />} disabled={hours.length >= 14} onClick={() => set({ hours: [...hours, START] })}>More hours</Button>{zone && <Text size="xs" c="dimmed">Time zone: {zone}</Text>}</Group>}
      {errors.hours && <Text size="xs" c="red">{errors.hours}</Text>}
    </Stack>
  );
}
