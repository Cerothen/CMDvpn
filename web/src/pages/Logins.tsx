import { Button, Group, MultiSelect, PasswordInput, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { api, refresh, useStatus, type SavedLogin, type Status } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, saved, useForm } from '../kit/form';

const usedBy = (s: Status, id: string) => s.profiles.filter((p) => p.login === id);

function useRemove() {
  const confirm = useConfirm(), s = useStatus();
  return async (l: SavedLogin) => {
    const names = usedBy(s, l.id).map((p) => p.name).join(', ');
    const ok = await confirm({ title: `Delete the login "${l.name}"?`, body: names ? `These VPNs keep working with it, each with a copy of its own: ${names}.` : 'No VPN uses it.', confirmLabel: 'Delete', danger: true });
    return ok && act(async () => { await api('removeLogin', { id: l.id }); await refresh(); }, 'Deleted');
  };
}

function LoginEditor({ id, onClose, onSaved }: EditorProps) {
  const s = useStatus(), old = s.logins.find((l) => l.id === id), remove = useRemove();
  const f = useForm({ name: old?.name ?? '', user: old?.user ?? '', pass: '', vpns: id ? usedBy(s, id).map((p) => p.id) : [] as string[] }, {
    name: (d) => (d.name.trim() ? '' : 'Give the login a name, such as your provider\'s.'),
    user: (d) => (d.user.trim() ? '' : 'Enter the username from your VPN provider.'),
    pass: (d) => (d.pass || old ? '' : 'Enter the password from your VPN provider.'),
  });
  const can = s.profiles.filter((p) => p.needsAuth), other = (login: string) => s.logins.find((l) => l.id === login && l.id !== id)?.name;
  const save = async () => {
    let made = '';
    const ok = await f.save(async (d) => {
      const r = await api<{ id?: string; reconnecting: boolean }>(old ? 'editLogin' : 'addLogin', { ...d, ...(old ? { id } : {}) });
      made = r.id ?? ''; await refresh(); saved(r.reconnecting ? 'Saved. The VPN is reconnecting' : 'Saved');
    });
    if (ok) { if (made) onSaved?.(made); onClose(); }
  };
  if (id && !old) return <EditorWindow title="Login not found"><Text size="sm">This login has been deleted.</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : 'New saved login')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>Delete</Button>}>
      <Stack gap="sm" maw={716}>
        <TextInput label="Name" placeholder="Your VPN provider" maxLength={60} data-autofocus {...f.text('name')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label="VPN username" autoComplete="off" {...f.text('user')} />
          <PasswordInput label="VPN password" autoComplete="new-password" description={old ? 'Leave blank to keep the saved one.' : undefined} {...f.text('pass')} />
        </SimpleGrid>
        <MultiSelect label="Used by" description={can.length ? 'This replaces the login these VPNs have now. One you take out keeps this login as its own.' : 'None of your VPNs needs a username and password yet.'} disabled={!can.length} searchable clearable
          data={can.map((p) => ({ value: p.id, label: other(p.login) ? `${p.name} (now uses ${other(p.login)})` : p.name }))} value={f.d.vpns} error={f.errors.vpns} onChange={(vpns) => f.set({ vpns })} />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('login', LoginEditor);

export function Logins() {
  const s = useStatus(), editor = useEditor(), remove = useRemove();
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">A provider's username and password, set once for all the VPNs that use them.</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('login', null)}>New saved login</Button></Group>
      <DataTable rows={s.logins} id={(l) => l.id} name={(l) => l.name} empty="No saved logins yet. Each VPN uses its own." onOpen={(l) => editor.open('login', l.id)} actions={[{ label: 'Delete', color: 'red', onClick: (l) => void remove(l) }]}
        columns={[
          { key: 'name', title: 'Name', card: 'title', value: (l) => l.name },
          { key: 'user', title: 'Username', card: 'line', value: (l) => l.user },
          { key: 'vpns', title: 'Used by', card: 'line', value: (l) => usedBy(s, l.id).map((p) => p.name).join(', ') || 'No VPN' },
        ]} />
    </Stack>
  );
}
