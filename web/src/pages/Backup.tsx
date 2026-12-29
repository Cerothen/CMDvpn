import { Alert, Badge, Button, Card, FileButton, Group, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { IconDownload, IconFileUpload } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError, refresh, type SavedSet } from '../app/api';
import { dateTime } from '../app/format';
import { useConfirm, type ConfirmOptions } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { act, failed, saved, useForm } from '../kit/form';
import { t } from '../i18n';
import { say } from '../app/gateway';
import { Option } from '../kit/Option';

interface File1 { format?: string; at?: number; gateway?: { profiles?: { name: string }[]; clients?: { name: string }[] } }

const short = (list: string[], n: number) => (list.length > n ? [...list.slice(0, n - 1), t('backup.more', { x: list.length - n + 1 })] : list);
/** Says no to locking out this device, unless the person insists. */
async function orLockOut<T>(confirm: (o: ConfirmOptions) => Promise<boolean>, confirmLabel: string, send: (confirmSelf: boolean) => Promise<T>) {
  try { return await send(false); } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 409 || !(await confirm({ title: t('backup.lockOutThisDevice'), danger: true, confirmLabel, body: t('backup.useAnotherDevice', { error: e.message }) }))) throw e;
    return send(true);
  }
}
const KIND = (): Partial<Record<SavedSet['kind'], string>> => ({ first: t('backup.firstBackup'), before: t('backup.beforeRollingBack'), rollback: t('backup.rolledBack'), import: t('backup.settingsImported') });
/** What a set is about, in a few words. */
const about = (s: SavedSet) => (!s.readable ? t('backup.cantBeReadBecauseThe') : [KIND()[s.kind], ...(s.kind === 'rollback' || s.kind === 'import' ? [] : short(s.what.map(say), 4))].filter(Boolean).join(', ') || t('backup.settingsChanged'));

function Sets() {
  const confirm = useConfirm(), queries = useQueryClient(), [busy, setBusy] = useState(0);
  const { data, error, isPending } = useQuery({ queryKey: ['backups'], queryFn: () => api<{ list: SavedSet[] }>('backups'), staleTime: 0, refetchInterval: 15_000 });
  const back = async (s: SavedSet) => {
    if (!(await confirm({ title: t('backup.rollBackTo', { t: dateTime(s.t) }), confirmLabel: t('backup.rollBack'), danger: true, listTitle: t('backup.whatChanges'), list: short(s.changes.map(say), 12), body: t('backup.theSettingsGoBackTo') }))) return;
    setBusy(s.id);
    await act(async () => {
      const r = await orLockOut(confirm, t('backup.rollBackAnyway'), (confirmSelf) => api<{ reconnecting: boolean; warning?: string }>('rollback', { id: s.id, confirmSelf }));
      if (r.warning) failed(say(r.warning)); else saved(r.reconnecting ? t('backup.settingsRolledBackTheVpn') : t('backup.settingsRolledBack'));
      await Promise.all([refresh(), queries.invalidateQueries()]);
    });
    setBusy(0);
  };
  return (
    <Card withBorder>
      <Title order={5} mb="xs">{t('backup.automaticBackups')}</Title>
      <Text size="sm" c="dimmed" mb="sm" maw={716}>{t('backup.savedAfterEachChangeTo')}</Text>
      {error ? <Alert color="red">{error.message}</Alert> : (
        <DataTable<SavedSet> rows={data?.list ?? []} loading={isPending} pageSize={10} id={(s) => String(s.id)} sort={{ columnAccessor: 'when', direction: 'desc' }} empty={t('backup.noBackupsYet')} columns={[
          { key: 'when', title: t('common.saved'), value: (s) => s.id, render: (s) => dateTime(s.t), card: 'title' },
          { key: 'what', title: t('backup.whatChanged'), value: about, filter: 'text', card: 'line', render: (s) => <Text size="sm" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{about(s)}</Text> },
          { key: 'holds', title: t('backup.contains'), value: (s) => (s.readable ? `${t('n.vpn', { count: s.vpns })}, ${t('n.client', { count: s.clients })}` : ''), card: 'line' },
          { key: 'go', title: '', value: () => '', card: 'badge', render: (s) => (!s.readable ? null : s.changes.length ? <Button size="compact-sm" variant="light" loading={busy === s.id} disabled={!!busy} onClick={() => void back(s)}>{t('backup.rollBack')}</Button> : <Badge variant="light" tt="none" color="green">{t('backup.sameAsNow')}</Badge>) },
        ]} />
      )}
    </Card>
  );
}

export function Backup() {
  const confirm = useConfirm(), queries = useQueryClient(), f = useForm({ password: '' }, { password: (d) => (d.password ? '' : t('backup.enterYourWebPassword')) });
  const download = async (d: { password: string }) => {
    const text = JSON.stringify(await api('export', d), null, 1), url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = document.createElement('a');
    a.href = url; a.download = `cmdvpn-settings-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setTimeout(() => f.reset({ password: '' })); saved(t('backup.settingsExportedKeepTheFile'));
  };
  const load = (file: File | null) => file && act(async () => {
    let data: File1; try { data = JSON.parse(await file.text()); } catch { throw new Error(t('backup.thatIsNotASettings')); }
    if (data?.format !== 'cmdvpn-settings') throw new Error(t('backup.thatIsNotASettings'));
    const g = data.gateway ?? {};
    if (!(await confirm({ title: t('backup.replaceAllSettings'), danger: true, confirmLabel: t('backup.replaceSettings'), body: t('backup.theFileHasAndThey', { x: t('n.vpn', { count: g.profiles?.length ?? 0 }), x2: t('n.client', { count: g.clients?.length ?? 0 }) }) }))) return;
    const r = await orLockOut(confirm, t('backup.replaceAnyway'), (confirmSelf) => api<{ warning?: string }>('import', { data, confirmSelf }));
    await Promise.all([refresh(), queries.invalidateQueries()]); if (r.warning) failed(say(r.warning)); else saved(t('backup.settingsReplacedTheVpnIs'));
  });
  return (
    <Stack>
      <Sets />
      <Card withBorder>
        <Option id="export"><Title order={5} mb="xs">{t('backup.exportSettings')}</Title>
        <Stack gap="sm" maw={716}>
          <Text size="sm" c="dimmed">{t('backup.oneFileWithYourVpns')}</Text>
          <Alert color="orange" title={t('backup.theFileHoldsYourVpn')}>{t('backup.anyoneWhoHasItCan')}</Alert>
          <form onSubmit={(e) => { e.preventDefault(); void f.save(download); }}>
            <Group align="flex-end"><PasswordInput label={t('backup.webPassword')} autoComplete="current-password" w={300} {...f.text('password')} /><Button type="submit" loading={f.saving} leftSection={<IconDownload size={16} />}>{t('backup.export')}</Button></Group>
          </form>
        </Stack></Option>
      </Card>
      <Card withBorder>
        <Option id="import"><Title order={5} mb="xs">{t('backup.importSettings')}</Title>
        <Stack gap="sm" maw={716} align="flex-start">
          <Text size="sm" c="dimmed">{t('backup.replacesEverythingSetUpHere')}</Text>
          <FileButton onChange={(x) => void load(x)} accept=".json,application/json">{(p) => <Button {...p} variant="light" leftSection={<IconFileUpload size={16} />}>{t('common.chooseFile')}</Button>}</FileButton>
        </Stack></Option>
      </Card>
    </Stack>
  );
}
