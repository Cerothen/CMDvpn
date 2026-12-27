import { Badge, Button, Group, NumberInput, SegmentedControl, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { api, refresh, useStatus, type Source } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, saved, useForm } from '../kit/form';
import { info, Two } from '../kit/parts';
import { about } from '../text';

type Num = number | string;
const KIND = { download: 'Download', iperf3: 'iperf3' };
const whole = (v: Num, lo: number, hi: number, message: string) => (v !== '' && Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? '' : message);
/** What a test with it does, as the start of a sentence. */
export const loads = (x: Source) => (x.kind === 'iperf3' ? `Downloads for ${x.secs} seconds from an iperf3 server` : `Downloads up to ${x.size} MB`);
const place = (x: Source) => (x.kind === 'iperf3' ? `${x.host}, port ${x.port}${x.portTo !== x.port ? ` to ${x.portTo}` : ''}` : x.url ?? '');

function ProviderEditor({ id, onClose }: EditorProps) {
  const old = useStatus().speed.sources.find((x) => x.id === id);
  const f = useForm<{ name: string; kind: Source['kind']; url: string; size: Num; host: string; port: Num; portTo: Num; secs: Num }>({
    name: old?.name ?? '', kind: old?.kind ?? 'download', url: old?.url ?? '', size: old?.size ?? 50, host: old?.host ?? '', port: old?.port ?? 5201, portTo: old?.portTo && old.portTo !== old.port ? old.portTo : '', secs: old?.secs ?? 5,
  }, {
    name: (d) => (d.name.trim() ? '' : 'Give the provider a name.'),
    url: (d) => (d.kind !== 'download' || /^https?:\/\/\S+$/i.test(d.url.trim()) ? '' : 'Enter a full address that starts with https:// or http://.'),
    size: (d) => (d.kind === 'download' ? whole(d.size, 5, 1000, 'Enter from 5 to 1000 MB.') : ''),
    host: (d) => (d.kind !== 'iperf3' || d.host.trim() ? '' : 'Enter the server\'s hostname or IP address.'),
    port: (d) => (d.kind === 'iperf3' ? whole(d.port, 1, 65535, 'Enter a port from 1 to 65535.') : ''),
    portTo: (d) => (d.kind !== 'iperf3' || d.portTo === '' ? '' : whole(d.portTo, Number(d.port) || 1, 65535, 'Enter a port that is not lower than the first, or leave it blank.')),
    secs: (d) => (d.kind === 'iperf3' ? whole(d.secs, 1, 30, 'Enter from 1 to 30 seconds.') : ''),
  });
  const num = (k: 'size' | 'port' | 'portTo' | 'secs') => ({ allowDecimal: false, value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  const save = async () => { if (await f.save(async (d) => { await api('saveSource', { ...(old ? { id: old.id } : {}), ...d }); await refresh(); })) { saved(); onClose(); } };
  return (
    <EditorWindow title={old ? old.name : 'New provider'} dirty={f.dirty} saving={f.saving} onSave={() => void save()}>
      <Stack gap="sm">
        <TextInput label="Name" maxLength={60} data-autofocus {...f.text('name')} />
        <div><Text size="sm" fw={500} mb={4}>Type</Text><SegmentedControl aria-label="Type" data={[{ value: 'download', label: 'Download a file' }, { value: 'iperf3', label: 'iperf3 server' }]} value={f.d.kind} onChange={(v) => f.set({ kind: v as Source['kind'] })} /></div>
        {f.d.kind === 'download' ? <>
          <TextInput {...info('File address', about.sourceUrl)} placeholder="https://speed.example.com/100MB.bin" {...f.text('url')} />
          <SimpleGrid cols={{ base: 1, sm: 2 }}><NumberInput {...info('Download up to', about.sourceSize)} suffix=" MB" min={5} max={1000} {...num('size')} /></SimpleGrid>
        </> : <>
          <TextInput {...info('Server', about.sourceHost)} placeholder="iperf.example.com" {...f.text('host')} />
          <SimpleGrid cols={{ base: 1, sm: 3 }}>
            <NumberInput {...info('Port', about.sourcePort)} min={1} max={65535} {...num('port')} />
            <NumberInput {...info('Last port', about.sourcePortTo)} placeholder="Same" min={1} max={65535} {...num('portTo')} />
            <NumberInput {...info('Test each VPN for', about.sourceSecs)} suffix=" seconds" min={1} max={30} {...num('secs')} />
          </SimpleGrid>
        </>}
      </Stack>
    </EditorWindow>
  );
}
registerEditor('provider', ProviderEditor);

export function Providers() {
  const s = useStatus(), main = s.settings.speed.source, editor = useEditor(), confirm = useConfirm();
  const remove = async (x: Source) => {
    if (!(await confirm({ title: `Delete the provider "${x.name}"?`, body: x.id === main ? 'It is the main one. Cloudflare takes its place, and the VPNs are tested again.' : 'Its earlier results stay in the list of speed tests.', confirmLabel: 'Delete', danger: true }))) return;
    await act(async () => { await api('removeSource', { id: x.id }); await refresh(); }, 'Deleted');
  };
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">The main provider is used for automatic tests, and its results decide which VPN is best.</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('provider', null)}>New provider</Button></Group>
      <DataTable rows={s.speed.sources} id={(x) => x.id} name={(x) => x.name} actions={[
        { label: 'Make main', onClick: (x) => void act(async () => { await api('mainSource', { id: x.id }); await refresh(); }, `"${x.name}" is the main provider now`), hidden: (x) => x.id === main },
        { label: 'Edit', onClick: (x) => editor.open('provider', x.id), hidden: (x) => x.builtIn },
        { label: 'Delete', color: 'red', onClick: (x) => void remove(x), hidden: (x) => x.builtIn },
      ]}
        columns={[
          { key: 'name', title: 'Name', card: 'title', value: (x) => x.name, render: (x) => <Group gap="xs" wrap="nowrap">{x.name}{x.id === main && <Badge variant="light" tt="none">Main</Badge>}</Group> },
          { key: 'kind', title: 'Type', card: 'badge', filter: 'select', value: (x) => KIND[x.kind] },
          { key: 'place', title: 'Address', card: 'line', filter: 'text', value: place, render: (x) => <Two sub={x.builtIn ? 'Built in' : undefined}><span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{place(x)}</span></Two> },
          { key: 'each', title: 'For each VPN', card: 'line', value: (x) => (x.kind === 'iperf3' ? `${x.secs} seconds` : `Up to ${x.size} MB`) },
        ]} />
    </Stack>
  );
}
