import { Anchor, Button, Checkbox, Group, Loader, NumberInput, PasswordInput, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { api, refresh, useStatus, type Alert, type AlertField, type AlertForm } from '../app/api';
import { ago, plural } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { DataTable } from '../kit/DataTable';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, failed, saved, useForm } from '../kit/form';
import { info, Two } from '../kit/parts';
import { about } from '../text';

const EVENTS: { id: string; label: string; short: string; text: string }[] = [
  { id: 'leak', label: 'A leak is caught', short: 'Leaks', text: 'The leak watch or a leak test found something wrong.' },
  { id: 'down', label: 'All VPNs are down', short: 'VPNs down', text: 'No VPN works, so clients have no internet. Also when one works again.' },
  { id: 'switch', label: 'The VPN switches', short: 'Switches', text: 'The gateway went to another VPN by itself.' },
  { id: 'device', label: 'A new device is waiting for approval', short: 'New devices', text: 'Once for each device.' },
  { id: 'update', label: 'A new version is out', short: 'Updates', text: 'Once for each version. Also how an automatic update went.' },
];

// The forms come from the gateway and stay the same until the page is loaded again.
let forms: AlertForm[] = [];
function useForms() {
  const [list, setList] = useState(forms);
  useEffect(() => { if (!forms.length) api<{ forms: AlertForm[] }>('alertForms').then((r) => { forms = r.forms; setList(forms); }, failed); }, []);
  return list;
}

const test = (a: Alert) => act(async () => { try { await api('testAlert', { id: a.id }); } finally { await refresh(); } }, `Test sent to "${a.name}"`);
function useRemove() {
  const confirm = useConfirm();
  return async (a: Alert) => {
    const ok = await confirm({ title: `Delete the alert "${a.name}"?`, body: a.waiting ? `${plural(a.waiting, 'message')} still waiting to be sent to it will be dropped.` : 'Nothing is sent there any more.', confirmLabel: 'Delete', danger: true });
    return ok && act(async () => { await api('removeAlert', { id: a.id }); await refresh(); }, 'Deleted');
  };
}

type Values = Record<string, unknown> & { name: string; kind: string; events: string[]; forget: string[] };

function Form({ old, list, onClose, onSaved }: { old?: Alert; list: AlertForm[] } & Omit<EditorProps, 'id'>) {
  const remove = useRemove(), [testing, setTesting] = useState(false);
  const fieldsOf = (kind: string) => list.find((x) => x.id === kind)?.fields ?? [];
  const blank = (kind: string) => Object.fromEntries(fieldsOf(kind).map((x) => [x.key, (old?.kind === kind ? old.fields[x.key] : undefined) ?? x.start ?? (x.type === 'yes' ? false : '')]));
  const isKept = (d: Values, x: AlertField) => old?.kind === d.kind && old.kept.includes(x.key) && !d.forget.includes(x.key);
  const start: Values = { name: old?.name ?? '', events: old?.events ?? EVENTS.map((e) => e.id), forget: [], ...blank(old?.kind ?? list[0].id), kind: old?.kind ?? list[0].id };
  const needed = (key: string) => (d: Values) => { const x = fieldsOf(d.kind).find((f) => f.key === key); return x?.need && !x.optional && !String(d[key] ?? '').trim() && !isKept(d, x) ? x.need : ''; };
  const f = useForm<Values>(start, {
    name: (d) => (d.name.trim() ? '' : 'Give the alert a name.'),
    events: (d) => (d.events.length ? '' : 'Choose at least one thing to be told about.'),
    ...Object.fromEntries(list.flatMap((k) => k.fields).map((x) => [x.key, needed(x.key)])),
  });
  const save = async () => {
    let made = '';
    const ok = await f.save(async ({ name, kind, events, forget, ...rest }) => {
      const r = await api<{ id: string }>('saveAlert', { ...(old ? { id: old.id } : {}), name, kind, events, forget, fields: Object.fromEntries(fieldsOf(kind).map((x) => [x.key, rest[x.key]])) });
      made = r.id; await refresh();
    });
    if (ok) { saved(old ? 'Saved' : 'Saved. Send a test from the list to see if it arrives'); if (!old) onSaved?.(made); onClose(); }
  };
  const field = (x: AlertField) => {
    const label = x.about ? info(x.label, x.about) : { label: x.label };
    if (x.type === 'yes') return <Checkbox key={x.key} label={x.about ? info(x.label, x.about).label : x.label} checked={f.d[x.key] === true} onChange={(e) => f.set({ [x.key]: e.currentTarget.checked })} />;
    if (x.type === 'choice') return <Select key={x.key} {...label} allowDeselect={false} data={x.options!.map(([value, name]) => ({ value, label: name }))} value={String(f.d[x.key])} error={f.errors[x.key]} onChange={(v) => f.set({ [x.key]: v, ...(x.key === 'mode' && 'port' in f.d ? { port: { starttls: 587, ssl: 465, insecure: 25 }[v!] } : {}) })} />;
    if (x.type === 'number') return <NumberInput key={x.key} {...label} allowDecimal={false} min={1} max={65535} value={f.d[x.key] as number} error={f.errors[x.key]} onChange={(v) => f.set({ [x.key]: v })} />;
    if (x.type === 'text') return <TextInput key={x.key} {...label} description={x.optional ? 'Optional' : undefined} placeholder={x.placeholder} autoComplete="off" {...f.text(x.key)} />;
    const kept = isKept(f.d, x), had = old?.kind === f.d.kind && old.kept.includes(x.key);
    return (
      <Stack key={x.key} gap={6}>
        <PasswordInput {...label} description={kept ? 'Leave blank to keep the saved one.' : x.optional ? 'Optional' : undefined} placeholder={kept ? undefined : x.placeholder} autoComplete="new-password" {...f.text(x.key)} />
        {had && x.optional && <Checkbox size="xs" label="Remove the saved one" checked={f.d.forget.includes(x.key)} onChange={(e) => f.set({ forget: e.currentTarget.checked ? [...f.d.forget, x.key] : f.d.forget.filter((k) => k !== x.key) })} />}
        {x.link && <Text size="xs" c="dimmed">See <Anchor inherit href={x.link} target="_blank" rel="noreferrer">the list of services Apprise supports</Anchor>, and how the URL is written for each.</Text>}
      </Stack>
    );
  };
  return (
    <EditorWindow title={f.d.name || (old ? old.name : 'New alert')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Group gap="xs"><Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>Delete</Button><Button variant="light" disabled={f.dirty} loading={testing} onClick={async () => { setTesting(true); await test(old); setTesting(false); }}>Send test</Button></Group>}>
      <Stack gap="md" maw={716}>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label="Name" placeholder="My phone" maxLength={60} data-autofocus {...f.text('name')} />
          <Select {...info('Service', about.alertKind)} searchable allowDeselect={false} data={list.map((x) => ({ value: x.id, label: x.name }))} value={f.d.kind} error={f.errors.kind} onChange={(kind) => { if (kind) f.set({ ...blank(kind), kind, forget: [] }); }} />
        </SimpleGrid>
        {fieldsOf(f.d.kind).map(field)}
        <Checkbox.Group label="Tell me when" value={f.d.events} error={f.errors.events} onChange={(events) => f.set({ events })}>
          <Stack gap="xs" mt="xs">{EVENTS.map((e) => <Checkbox key={e.id} value={e.id} label={e.label} description={e.text} />)}</Stack>
        </Checkbox.Group>
      </Stack>
    </EditorWindow>
  );
}
function AlertEditor({ id, ...rest }: EditorProps) {
  const old = useStatus().alerts.find((a) => a.id === id), list = useForms();
  if (id && !old) return <EditorWindow title="Alert not found"><Text size="sm">This alert has been deleted.</Text></EditorWindow>;
  if (!list.length) return <EditorWindow title={old?.name ?? 'New alert'}><Loader size="sm" /></EditorWindow>;
  return <Form old={old} list={list} {...rest} />;
}
registerEditor('alert', AlertEditor);

function Result({ a }: { a: Alert }) {
  const waiting = a.waiting ? `${plural(a.waiting, 'message')} waiting${a.last?.error ? '' : a.home ? '' : ' for a VPN'}` : undefined;
  if (!a.last) return <Two sub={waiting}>Nothing sent yet</Two>;
  if (a.last.error) return <Two sub={<span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{a.last.error}{waiting && `. ${waiting}`}</span>}><Text inherit c="red">Failed, {ago(a.last.t).toLowerCase()}</Text></Two>;
  return <Two sub={waiting}>Sent, {ago(a.last.t).toLowerCase()}</Two>;
}

export function Alerts() {
  const s = useStatus(), editor = useEditor(), remove = useRemove(), list = useForms();
  const kind = (a: Alert) => list.find((x) => x.id === a.kind)?.name ?? a.kind;
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed">Messages to your phone, chat or mailbox when something needs you.</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('alert', null)}>New alert</Button></Group>
      <DataTable rows={s.alerts} id={(a) => a.id} name={(a) => a.name} empty="No alerts yet. You only see problems when you open this page." onOpen={(a) => editor.open('alert', a.id)}
        actions={[{ label: 'Send test', onClick: (a) => void test(a) }, { label: 'Delete', color: 'red', onClick: (a) => void remove(a) }]}
        columns={[
          { key: 'name', title: 'Name', card: 'title', value: (a) => a.name },
          { key: 'kind', title: 'Service', card: 'line', value: kind, render: (a) => <Two sub={a.place && a.place !== kind(a) ? <span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{a.place}</span> : undefined}>{kind(a)}</Two> },
          { key: 'events', title: 'Tells you about', card: 'line', value: (a) => (a.events.length === EVENTS.length ? 'Everything' : EVENTS.filter((e) => a.events.includes(e.id)).map((e) => e.short).join(', ')) },
          { key: 'way', title: 'Reached', card: 'line', value: (a) => (a.home ? 'Directly, at home' : 'Through the VPN') },
          { key: 'last', title: 'Last message', card: 'line', value: (a) => a.last?.t ?? 0, render: (a) => <Result a={a} /> },
          { key: 'on', title: 'On', card: 'badge', value: (a) => (a.enabled ? 'On' : 'Off'), render: (a) => <span onClick={(e) => e.stopPropagation()}><Switch checked={a.enabled} aria-label={`Send alerts to ${a.name}`} onChange={(e) => { const on = e.currentTarget.checked; void act(async () => { await api('enableAlert', { id: a.id, on }); await refresh(); }); }} /></span> },
        ]} />
    </Stack>
  );
}
