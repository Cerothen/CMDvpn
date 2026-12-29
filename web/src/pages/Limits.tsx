import { Button, Group, NativeSelect, NumberInput, Progress, Stack, Switch, Text, TextInput } from '@mantine/core';
import { api, refresh, type Limit, type Quota } from '../app/api';
import { byteUnit, size, time } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { act } from '../kit/form';
import { info } from '../help/help';
import { t } from '../i18n';
import { Option } from '../kit/Option';

const SIZES = [['TB', 1e12], ['GB', 1e9], ['MB', 1e6]] as const, UNITS = { hour: 720, day: 366, week: 52, month: 24 }, TOP = 1e15;
type Unit = Limit['unit'];
/** A limit while it is being typed. */
export interface Draft { on: boolean; amount: string; size: string; n: string; unit: Unit; start: string }

const field = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Where periods usually start: the first of the month, Monday or today. */
function usual(unit: Unit) {
  const d = new Date();
  if (unit === 'month') d.setDate(1);
  if (unit === 'week') d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  return field(d);
}
export function toDraft(l?: Limit | null): Draft {
  if (!l) return { on: false, amount: '', size: 'GB', n: '1', unit: 'month', start: usual('month') };
  const [name, one] = SIZES.find(([, x]) => l.bytes >= x) ?? SIZES[2];
  return { on: true, amount: String(l.bytes / one), size: name, n: String(l.n), unit: l.unit, start: l.start };
}
const bytes = (d: Draft) => Math.round(Number(d.amount) * (SIZES.find(([x]) => x === d.size)?.[1] ?? 0));
export const toLimit = (d: Draft): Limit | null => (d.on ? { bytes: bytes(d), n: Number(d.n), unit: d.unit, start: d.start } : null);
export function limitError(d: Draft) {
  if (!d.on) return '';
  if (!(bytes(d) >= 1e6 && bytes(d) <= TOP)) return t('limits.enterADataLimitFrom');
  if (!Number.isInteger(Number(d.n)) || Number(d.n) < 1 || Number(d.n) > UNITS[d.unit]) return t('limits.enterAPeriodFrom1', { x: t(`n.${d.unit}`, { count: UNITS[d.unit] }) });
  return d.start ? '' : t('limits.chooseTheDateOnWhich');
}

/** "320 GB of 1 TB", with a bar. Nothing without a limit. */
export function QuotaBar({ limit, quota }: { limit: Limit | null; quota: Quota | null }) {
  if (!limit || !quota) return null;
  const part = quota.used / limit.bytes * 100;
  return <div><Text size="xs" style={{ whiteSpace: 'nowrap' }} c={quota.full ? 'orange' : 'dimmed'}>{t('limits.of', { used: size(quota.used), bytes: size(limit.bytes) })}</Text><Progress size={4} mt={2} maw={120} value={Math.min(100, part)} color={part >= 90 ? 'orange' : undefined} aria-label={t('limits.dataLimitUsed')} /></div>;
}

export function LimitFields({ kind, id, name, limit, quota, draft, set, error }: { kind: 'vpn' | 'client'; id: string | null; name: string; /** As saved. */ limit?: Limit | null; quota?: Quota | null; draft: Draft; set: (d: Draft) => void; error?: string }) {
  const confirm = useConfirm(), put = (x: Partial<Draft>) => set({ ...draft, ...x });
  const again = async () => {
    if (!(await confirm({ title: t('limits.startTheDataCountOf', { name }), body: t('limits.itCountsFromZeroFor'), confirmLabel: t('limits.startAgain') }))) return;
    await act(async () => { await api('resetLimit', { [kind]: id }); await refresh(); }, t('limits.countingFromZero'));
  };
  return (
    <Stack gap="xs">
      <Option id="limit"><Switch {...info(t('limits.dataLimit'), kind === 'vpn' ? t('about.vpnLimit') : t('about.clientLimit'))} checked={draft.on} onChange={(e) => put({ on: e.currentTarget.checked })} /></Option>
      {draft.on && (
        <Group gap="xs" align="flex-end">
          <NumberInput label={t('limits.amount')} w={110} min={0} decimalScale={3} hideControls placeholder="100" value={draft.amount} onChange={(v) => put({ amount: String(v) })} />
          <NativeSelect aria-label={t('limits.unitOfTheAmount')} w={76} data={SIZES.map(([x]) => ({ value: x, label: byteUnit(x) }))} value={draft.size} onChange={(e) => put({ size: e.currentTarget.value })} />
          <NumberInput label={t('limits.over')} w={76} min={1} max={UNITS[draft.unit]} allowDecimal={false} value={draft.n} onChange={(v) => put({ n: String(v) })} />
          <NativeSelect aria-label={t('limits.unitOfThePeriod')} w={110} data={Object.keys(UNITS).map((u) => ({ value: u, label: t(`unit.${u as Unit}`, { count: Number(draft.n) }) }))} value={draft.unit} onChange={(e) => { const unit = e.currentTarget.value as Unit; put({ unit, start: usual(unit) }); }} />
          <TextInput {...info(t('limits.countedFrom'), t('about.limitStart'))} type="date" value={draft.start} onChange={(e) => put({ start: e.currentTarget.value })} />
        </Group>
      )}
      {error && <Text size="xs" c="red">{error}</Text>}
      {draft.on && limit && quota && (
        <Group gap="xs">
          <Text size="sm" c="dimmed">{t('limits.ofUsedInThisPeriod', { used: size(quota.used), bytes: size(limit.bytes), x: t(`n.${limit.unit}`, { count: limit.n }), to: time(quota.to) })}</Text>
          <Button size="compact-xs" variant="default" disabled={!quota.used} onClick={() => void again()}>{t('limits.startCountAgain')}</Button>
        </Group>
      )}
    </Stack>
  );
}
