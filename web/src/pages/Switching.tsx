import { Card, NumberInput, Select, SimpleGrid, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { useStatus, type Settings } from '../app/api';
import { ordered, ruleOf } from '../app/state';
import { useForm, useUnsaved } from '../kit/form';
import { info } from '../help/help';
import { between, SaveBar, saveSettings, type Num } from './Settings';
import { t } from '../i18n';
import { Option } from '../kit/Option';

/** A time of day, or the hour in which clients use the least. */
export function AtTime({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const { quietHour } = useStatus();
  return (
    <>
      <Select {...info(t('switching.timeOfDay'), t('about.quietHour'))} allowDeselect={false} data={[{ value: 'quiet', label: t('switching.theQuietestHourNow', { quietHour }) }, { value: 'set', label: t('switching.aSetTime') }]} value={value ? 'set' : 'quiet'} onChange={(v) => onChange(v === 'set' ? quietHour : '')} />
      {value && <TextInput type="time" label={t('switching.setTime')} value={value} error={error} onChange={(e) => e.currentTarget.value && onChange(e.currentTarget.value)} />}
    </>
  );
}

const MODES = () => [{ value: 'stable', label: t('switching.onceItHasKeptWorking') }, { value: 'daily', label: t('switching.onceADayAtA') }, { value: 'off', label: t('switching.neverStayOnTheVpn') }];
/** For "Best connection": when another VPN is worth a switch. */
function ToFaster({ title }: { title: boolean }) {
  const all = useStatus(), s = all.settings;
  const f = useForm<{ slower: Num; delay: Num; manual: boolean }>({ slower: s.speed.slower, delay: s.speed.delay, manual: s.failback.manual }, { slower: (d) => between(d.slower, 10, 90, t('switching.theSpeedDifference')), delay: (d) => between(d.delay, 0, 1440, t('switching.theDelay')) });
  useUnsaved(f.dirty);
  const num = (k: 'slower' | 'delay') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  return (
    <Card withBorder>
      {title && <Title order={5} mb="xs">{t('vpns.bestConnection')}</Title>}
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{[t('switching.aVpnThatWorksIs'), s.speed.mode === 'off' ? t('switching.automaticSpeedTestsAreOff') : ''].join(' ')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="slower"><NumberInput {...info(t('switching.switchIfSlowerBy'), t('about.slower'))} suffix=" %" min={10} max={90} {...num('slower')} /></Option>
          <Option id="delay"><NumberInput {...info(t('switching.testAgainAfter'), t('about.delay'))} suffix={t('common.minutes')} min={0} max={1440} {...num('delay')} /></Option>
        </SimpleGrid>
        {ruleOf(all).order === 'best' && <Option id="manual"><Switch label={t('switching.alsoLeaveAVpnI')} checked={f.d.manual} onChange={(e) => f.set({ manual: e.currentTarget.checked })} /></Option>}
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings((): Partial<Settings> => ({ speed: { ...s.speed, slower: Number(d.slower), delay: Number(d.delay) }, failback: { ...s.failback, manual: d.manual } }))} />
    </Card>
  );
}
/** How many tunnels may be open at the same time. */
function Most() {
  const s = useStatus().settings;
  const f = useForm<{ on: boolean; most: Num }>({ on: s.maxVpns > 0, most: s.maxVpns || 10 }, { most: (d) => (d.on ? between(d.most, 1, 1e6, t('switching.theNumberOfVpns')) : '') });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Title order={5} mb="xs">{t('switching.connectedAtOnce')}</Title>
      <Option id="maxVpns"><Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('switching.eachGroupInUse')}</Text>
        <Switch label={t('switching.limitHowMany')} checked={f.d.on} onChange={(e) => f.set({ on: e.currentTarget.checked })} />
        {f.d.on && <NumberInput {...info(t('switching.mostVpns'), t('about.maxVpns'))} w={{ base: '100%', xs: 280 }} min={1} max={1e6} allowDecimal={false} value={f.d.most} error={f.errors.most} onBlur={f.text('most').onBlur} onChange={(most) => f.set({ most })} />}
      </Stack></Option>
      <SaveBar f={f} save={(d) => saveSettings(() => ({ maxVpns: d.on ? Number(d.most) : 0 }))} />
    </Card>
  );
}
/** Both ways only if the default and the groups don't all work the same. */
export function Switching() {
  const s = useStatus(), best = ordered(s, 'best'), mine = ordered(s, 'mine');
  return <Stack>{best && <ToFaster title={mine} />}{mine && <BackUp title={best} />}<Most /></Stack>;
}

function BackUp({ title }: { title: boolean }) {
  const all = useStatus(), s = all.settings, b = s.failback;
  const f = useForm<{ mode: string; after: Num; every: Num; at: string; wait: Num; to: string; manual: boolean }>(b, {
    after: (d) => between(d.after, 0, 1440, t('switching.theMinutesItMustWork')), every: (d) => between(d.every, 1, 240, t('switching.minutesBetweenTries')), wait: (d) => between(d.wait, 0, 24, t('switching.hoursToWaitForA')),
  });
  useUnsaved(f.dirty);
  const num = (k: 'after' | 'every' | 'wait') => ({ value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  return (
    <Card withBorder>
      {title && <Title order={5} mb="xs">{t('vpns.myOrder')}</Title>}
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{t('switching.whenAVpnFailsThe')}</Text>
        <Option id="goBack"><Select label={t('switching.goBackUpTheList')} allowDeselect={false} data={MODES()} value={f.d.mode} onChange={(v) => f.set({ mode: v ?? 'off' })} /></Option>
        {f.d.mode !== 'off' && (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              {f.d.mode === 'stable' ? <Option id="backAfter"><NumberInput {...info(t('switching.itMustWorkFor'), t('about.backAfter'))} suffix={t('common.minutes')} min={0} max={1440} {...num('after')} /></Option> : <AtTime value={f.d.at} error={f.errors.at} onChange={(at) => f.set({ at })} />}
              <Option id="backEvery"><NumberInput {...info(t('switching.tryItEvery'), t('about.backEvery'))} suffix={t('common.minutes')} min={1} max={240} {...num('every')} /></Option>
              <Option id="backWait"><NumberInput {...info(t('switching.waitForAQuietMoment'), t('about.backWait'))} suffix={t('common.hours')} min={0} max={24} {...num('wait')} /></Option>
              <Option id="backTo"><Select label={t('switching.goBackTo')} allowDeselect={false} data={[{ value: 'any', label: t('switching.anyVpnHigherInThe') }, { value: 'first', label: t('switching.onlyTheFirstInThe') }]} value={f.d.to} onChange={(v) => f.set({ to: v ?? 'any' })} /></Option>
            </SimpleGrid>
            {ruleOf(all).order === 'mine' && <Option id="manual"><Switch label={t('switching.alsoLeaveAVpnI')} checked={f.d.manual} onChange={(e) => f.set({ manual: e.currentTarget.checked })} /></Option>}
          </>
        )}
      </Stack>
      <SaveBar f={f} save={(d) => saveSettings((): Partial<Settings> => ({ failback: { ...d, after: Number(d.after), every: Number(d.every), wait: Number(d.wait) } }))} />
    </Card>
  );
}
