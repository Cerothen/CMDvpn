import { Alert, Button, Card, FileButton, Group, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { IconDownload, IconFileUpload } from '@tabler/icons-react';
import { api, ApiError, refresh } from '../app/api';
import { plural } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { act, failed, saved, useForm } from '../kit/form';

interface File1 { format?: string; at?: number; gateway?: { profiles?: { name: string }[]; clients?: { name: string }[] } }

export function Backup() {
  const confirm = useConfirm(), f = useForm({ password: '' }, { password: (d) => (d.password ? '' : 'Enter your web password.') });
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
    let r: { warning?: string }; const send = (confirmSelf: boolean) => api<{ warning?: string }>('import', { data, confirmSelf });
    try { r = await send(false); } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 409 || !(await confirm({ title: 'Lock out this device?', danger: true, confirmLabel: 'Replace anyway', body: `${e.message}. Use another device, or vpngw-unlock in the container, to get back in.` }))) throw e;
      r = await send(true);
    }
    await refresh(); if (r.warning) failed(r.warning); else saved('Settings replaced. The VPN is reconnecting');
  });
  return (
    <Stack>
      <Card withBorder>
        <Title order={5} mb="xs">Export settings</Title>
        <Stack gap="sm" maw={716}>
          <Text size="sm" c="dimmed">One file with your VPNs, saved logins, clients, schedules, networks and single sign-on, for a new container or as a backup. Statistics and the web password aren't in it.</Text>
          <Alert color="orange" title="The file holds your VPN keys and passwords">Anyone who has it can use your VPN account. It isn't encrypted.</Alert>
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
