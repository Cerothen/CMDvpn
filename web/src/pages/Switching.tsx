import { Card, NumberInput, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useStatus, type Settings } from '../app/api';
import { useForm, useUnsaved } from '../kit/form';
import { info } from '../kit/parts';
import { about } from '../text';
import { between, SaveBar, saveSettings, type Num } from './Settings';

/** A time of day, or the hour in which clients use the least. */
export function AtTime({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const { quietHour } = useStatus();
  return (
    <>
      <Select {...info('Time of day', about.quietHour)} allowDeselect={false} data={[{ value: 'quiet', label: `The quietest hour, now ${quietHour}` }, { value: 'set', label: 'A set time' }]} value={value ? 'set' : 'quiet'} onChange={(v) => onChange(v === 'set' ? quietHour : '')} />
      {value && <TextInput type="time" label="Set time" value={value} error={error} onChange={(e) => e.currentTarget.value && onChange(e.currentTarget.value)} />}
    </>
  );
}

const MODES = [{ value: 'stable', label: 'Once it has kept working for a while' }, { value: 'daily', label: 'Once a day, at a set or quiet time' }, { value: 'off', label: 'Never. Stay on the VPN that works' }];
export function Switching() {
  const s = useStatus().settings, b = s.failback;
  const f = useForm<{ mode: string; after: Num; every: Num; at: string; wait: Num; to: string; manual: boolean }>(b, {
    after: (d) => between(d.after, 0, 1440, 'The minutes it must work'), every: (d) => between(d.every, 1, 240, 'Minutes between tries'), wait: (d) => between(d.wait, 0, 24, 'Hours to wait for a quiet moment'),
  });
  useUnsaved(f.dirty);
  const num = (k: 'after' | 'every' | 'wait') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  return (
    <Card withBorder>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">When a VPN fails, the next one in the list takes over. This decides when to go back up. VPNs higher in the list are tried in the background first, and switching blocks clients for a few seconds.</Text>
        <Select label="Go back up the list" allowDeselect={false} data={MODES} value={f.d.mode} onChange={(v) => f.set({ mode: v ?? 'off' })} />
        {f.d.mode !== 'off' && (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              {f.d.mode === 'stable' ? <NumberInput {...info('It must work for', about.backAfter)} suffix=" minutes" min={0} max={1440} {...num('after')} /> : <AtTime value={f.d.at} error={f.errors.at} onChange={(at) => f.set({ at })} />}
              <NumberInput {...info('Try it every', about.backEvery)} suffix=" minutes" min={1} max={240} {...num('every')} />
              <NumberInput {...info('Wait for a quiet moment for up to', about.backWait)} suffix=" hours" min={0} max={24} {...num('wait')} />
              <Select label="Go back to" allowDeselect={false} data={[{ value: 'any', label: 'Any VPN higher in the list' }, { value: 'first', label: 'Only the first in the list' }]} value={f.d.to} onChange={(v) => f.set({ to: v ?? 'any' })} />
            </SimpleGrid>
            <Switch label="Also leave a VPN I picked with Use now" checked={f.d.manual} onChange={(e) => f.set({ manual: e.currentTarget.checked })} />
          </>
        )}
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings((): Partial<Settings> => ({ failback: { ...d, after: Number(d.after), every: Number(d.every), wait: Number(d.wait) } }))} />
    </Card>
  );
}
