import { Button, Group, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { api, refresh, useStatus, type Forward } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, saved, useForm } from '../kit/form';
import { info } from '../kit/parts';
import { about } from '../text';

type Num = number | string;
const port = (v: Num) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 65535;

function PortEditor({ onClose }: EditorProps) {
  const s = useStatus(), usable = s.clients.filter((c) => c.ip);
  const f = useForm<{ proto: string; port: Num; client: string; toPort: Num }>({ proto: 'tcp', port: '', client: '', toPort: '' }, {
    port: (d) => (port(d.port) ? '' : 'Enter the port from your provider, from 1 to 65535.'), client: (d) => (d.client ? '' : 'Choose a client.'), toPort: (d) => (d.toPort === '' || port(d.toPort) ? '' : 'Choose a client port from 1 to 65535, or leave it blank.'),
  });
  const save = async () => { if (await f.save(async (d) => { await api('forward', d); await refresh(); })) { saved(); onClose(); } };
  return (
    <EditorWindow title="New forwarded port" dirty={f.dirty} saving={f.saving} onSave={() => void save()}>
      <Stack gap="sm">
        <div><Text size="sm" fw={500} mb={4}>Type</Text><SegmentedControl aria-label="Type" data={[{ value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }]} value={f.d.proto} onChange={(proto) => f.set({ proto })} /></div>
        <Select label="Client" description={usable.length ? 'Only clients with an IP address are listed.' : 'No client has an IP address yet. Give one an address first.'} searchable data={usable.map((c) => ({ value: c.id, label: c.name }))} value={f.d.client || null} error={f.errors.client} onChange={(v) => f.set({ client: v ?? '' })} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput {...info('Port from the provider', about.forwardPort)} min={1} max={65535} allowDecimal={false} value={f.d.port} error={f.errors.port} onBlur={f.text('port').onBlur} onChange={(v) => f.set({ port: v })} />
          <NumberInput {...info('Port on the client', about.forwardTo)} placeholder="Same" min={1} max={65535} allowDecimal={false} value={f.d.toPort} error={f.errors.toPort} onBlur={f.text('toPort').onBlur} onChange={(v) => f.set({ toPort: v })} />
        </SimpleGrid>
      </Stack>
    </EditorWindow>
  );
}
registerEditor('port', PortEditor);

export function Ports() {
  const s = useStatus(), editor = useEditor(), confirm = useConfirm();
  const remove = async (f: Forward) => {
    if (!(await confirm({ title: `Delete the forwarded port ${f.port} (${f.proto.toUpperCase()})?`, body: `"${f.name}" can no longer be reached through it.`, confirmLabel: 'Delete', danger: true }))) return;
    await act(async () => { await api('forward', { remove: s.forwards.indexOf(f) }); await refresh(); }, 'Deleted');
  };
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">Only works if your VPN provider gives you an incoming port.</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('port', null)}>New forwarded port</Button></Group>
      <DataTable rows={s.forwards} id={(f) => `${f.proto}-${f.port}`} name={(f) => `port ${f.port}`} empty="No ports are forwarded." actions={[{ label: 'Delete', color: 'red', onClick: (f) => void remove(f) }]}
        columns={[
          { key: 'port', title: 'Port', card: 'title', value: (f) => f.port },
          { key: 'proto', title: 'Type', card: 'badge', filter: 'select', value: (f) => f.proto.toUpperCase() },
          { key: 'name', title: 'Client', card: 'line', filter: 'text', value: (f) => f.name },
          { key: 'toPort', title: 'Port on the client', card: 'line', value: (f) => f.toPort },
        ]} />
    </Stack>
  );
}
