import { Alert, Badge, Button, Card, FileButton, Group, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { IconDownload, IconFileUpload } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError, refresh, type SavedSet } from '../app/api';
import { dateTime, plural } from '../app/format';
import { useConfirm, type ConfirmOptions } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { act, failed, saved, useForm } from '../kit/form';

interface File1 { format?: string; at?: number; gateway?: { profiles?: { name: string }[]; clients?: { name: string }[] } }

const short = (list: string[], n: number) => (list.length > n ? [...list.slice(0, n - 1), `${list.length - n + 1} more`] : list);
/** Says no to locking out this device, unless the person insists. */
async function orLockOut<T>(confirm: (o: ConfirmOptions) => Promise<boolean>, confirmLabel: string, send: (confirmSelf: boolean) => Promise<T>) {
  try { return await send(false); } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 409 || !(await confirm({ title: 'Lock out this device?', danger: true, confirmLabel, body: `${e.message}. Use another device, or vpngw-unlock in the container, to get back in.` }))) throw e;
    return send(true);
  }
}
const KIND: Partial<Record<SavedSet['kind'], string>> = { first: 'First backup', before: 'Before rolling back', rollback: 'Rolled back', import: 'Settings imported' };
/** What a set is about, in a few words. */
const about = (s: SavedSet) => (!s.readable ? 'Can\'t be read, because the key file was replaced' : [KIND[s.kind], ...(s.kind === 'rollback' || s.kind === 'import' ? [] : short(s.what, 4))].filter(Boolean).join(', ') || 'Settings changed');

function Sets() {
  const confirm = useConfirm(), queries = useQueryClient(), [busy, setBusy] = useState(0);
  const { data, error, isPending } = useQuery({ queryKey: ['backups'], queryFn: () => api<{ list: SavedSet[] }>('backups'), staleTime: 0, refetchInterval: 15_000 });
  const back = async (s: SavedSet) => {
    if (!(await confirm({ title: `Roll back to ${dateTime(s.t)}?`, confirmLabel: 'Roll back', danger: true, listTitle: 'What changes', list: short(s.changes, 12), body: 'The settings go back to how they were then. The present ones are kept as a backup, so you can undo this. The VPN reconnects only if its own settings change.' }))) return;
    setBusy(s.id);
    await act(async () => {
      const r = await orLockOut(confirm, 'Roll back anyway', (confirmSelf) => api<{ reconnecting: boolean; warning?: string }>('rollback', { id: s.id, confirmSelf }));
      if (r.warning) failed(r.warning); else saved(r.reconnecting ? 'Settings rolled back. The VPN is reconnecting' : 'Settings rolled back');
      await Promise.all([refresh(), queries.invalidateQueries()]);
    });
    setBusy(0);
  };
  return (
    <Card withBorder>
      <Title order={5} mb="xs">Automatic backups</Title>
      <Text size="sm" c="dimmed" mb="sm" maw={716}>Saved after each change to the settings. The newest 30 are kept. The web password, statistics and the All VPNs switch aren't part of them.</Text>
      {error ? <Alert color="red">{error.message}</Alert> : (
        <DataTable<SavedSet> rows={data?.list ?? []} loading={isPending} pageSize={10} id={(s) => String(s.id)} sort={{ columnAccessor: 'when', direction: 'desc' }} empty="No backups yet." columns={[
          { key: 'when', title: 'Saved', value: (s) => s.id, render: (s) => dateTime(s.t), card: 'title' },
          { key: 'what', title: 'What changed', value: about, filter: 'text', card: 'line', render: (s) => <Text size="sm" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{about(s)}</Text> },
          { key: 'holds', title: 'Contains', value: (s) => (s.readable ? `${plural(s.vpns, 'VPN')}, ${plural(s.clients, 'client')}` : ''), card: 'line' },
          { key: 'go', title: '', value: () => '', card: 'badge', render: (s) => (!s.readable ? null : s.changes.length ? <Button size="compact-sm" variant="light" loading={busy === s.id} disabled={!!busy} onClick={() => void back(s)}>Roll back</Button> : <Badge variant="light" tt="none" color="green">Same as now</Badge>) },
        ]} />
      )}
    </Card>
  );
}

export function Backup() {
  const confirm = useConfirm(), queries = useQueryClient(), f = useForm({ password: '' }, { password: (d) => (d.password ? '' : 'Enter your web password.') });
  const download = async (d: { password: string }) => {
    const text = JSON.stringify(await api('export', d), null, 1), url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = document.createElement('a');
    a.href = url; a.download = `cmdvpn-settings-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setTimeout(() => f.reset({ password: '' })); saved('Settings exported. Keep the file somewhere safe');
  };
  const load = (file: File | null) => file && act(async () => {
    let data: File1; try { data = JSON.parse(await file.text()); } catch { throw new Error('That is not a settings file from this gateway.'); }
    if (data?.format !== 'cmdvpn-settings') throw new Error('That is not a settings file from this gateway.');
    const g = data.gateway ?? {};
    if (!(await confirm({ title: 'Replace all settings?', danger: true, confirmLabel: 'Replace settings', body: `The file has ${plural(g.profiles?.length ?? 0, 'VPN')} and ${plural(g.clients?.length ?? 0, 'client')}. They replace everything set up here now, and the VPN reconnects. The web password and statistics stay as they are.` }))) return;
    const r = await orLockOut(confirm, 'Replace anyway', (confirmSelf) => api<{ warning?: string }>('import', { data, confirmSelf }));
    await Promise.all([refresh(), queries.invalidateQueries()]); if (r.warning) failed(r.warning); else saved('Settings replaced. The VPN is reconnecting');
  });
  return (
    <Stack>
      <Sets />
      <Card withBorder>
        <Title order={5} mb="xs">Export settings</Title>
        <Stack gap="sm" maw={716}>
          <Text size="sm" c="dimmed">One file with your VPNs, saved logins, clients, schedules, alerts, networks and single sign-on, for a new container or to keep somewhere else. The automatic backups are only on this gateway. Statistics and the web password aren't in it.</Text>
          <Alert color="orange" title="The file holds your VPN keys, passwords and alert tokens">Anyone who has it can use your VPN account and send messages in your name. It isn't encrypted.</Alert>
          <form onSubmit={(e) => { e.preventDefault(); void f.save(download); }}>
            <Group align="flex-end"><PasswordInput label="Web password" autoComplete="current-password" w={300} {...f.text('password')} /><Button type="submit" loading={f.saving} leftSection={<IconDownload size={16} />}>Export</Button></Group>
          </form>
        </Stack>
      </Card>
      <Card withBorder>
        <Title order={5} mb="xs">Import settings</Title>
        <Stack gap="sm" maw={716} align="flex-start">
          <Text size="sm" c="dimmed">Replaces everything set up here with what is in the file. The whole file is checked first, so a bad one changes nothing.</Text>
          <FileButton onChange={(x) => void load(x)} accept=".json,application/json">{(p) => <Button {...p} variant="light" leftSection={<IconFileUpload size={16} />}>Choose file</Button>}</FileButton>
        </Stack>
      </Card>
    </Stack>
  );
}
