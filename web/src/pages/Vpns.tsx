import { ActionIcon, Alert, Badge, Box, Button, Card, Checkbox, CloseButton, FileButton, Group, Menu, PasswordInput, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Tooltip } from '@mantine/core';
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { IconArrowDown, IconArrowUp, IconDotsVertical, IconFileUpload, IconGripVertical, IconPlus } from '@tabler/icons-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, refresh, useStatus, type Settings, type Status, type Vpn } from '../app/api';
import { ago, duration, plural, size, time } from '../app/format';
import { backText, spareText } from '../app/state';
import { useConfirm } from '../kit/Confirm';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, failed, saved, useForm } from '../kit/form';
import { Info, info, Two } from '../kit/parts';
import { about } from '../text';
import { noSpeedTest } from './Checks';
import { limitError, LimitFields, QuotaBar, toDraft, toLimit } from './Limits';
import { saveSettings } from './Settings';

const KIND = { wireguard: 'WireGuard', openvpn: 'OpenVPN' };
const OWN = 'own'; // no saved login has this ID
const wantsLogin = (text: string) => /^\s*auth-user-pass/m.test(text);

function useRemove() {
  const confirm = useConfirm(), s = useStatus();
  return async (list: Vpn[]) => {
    const n = list.length, one = n === 1, used = list.find((v) => v.current), left = s.profiles.some((v) => v.enabled && !list.some((x) => x.id === v.id));
    const again = `You can add ${one ? 'its file' : 'the files'} again later. ${one ? 'Its' : 'Their'} totals and address history are deleted too.`;
    const cut = used && `${one ? 'It' : `"${used.name}"`} is in use. ${left ? 'Another VPN takes over, and clients are blocked in between.' : 'No other VPN is switched on, so clients have no internet until you add one or switch one on.'}`;
    const ok = await confirm({
      title: one ? `Delete the VPN "${list[0].name}"?` : `Delete ${n} VPNs?`, body: <>{cut && <Text size="sm" mb="xs">{cut}</Text>}{again}</>,
      ...(one ? {} : { listTitle: 'These are deleted', list: [...list.slice(0, 10).map((v) => v.name), ...(n > 10 ? [`and ${n - 10} more`] : [])] }), confirmLabel: one ? 'Delete' : `Delete ${n} VPNs`, danger: true,
    });
    return ok && act(async () => { await api('removeProfiles', { ids: list.map((v) => v.id) }); await refresh(); }, one ? 'Deleted' : `${n} VPNs deleted`);
  };
}

const MAX_FILE = 100_000, tooLarge = 'That file is too large for a VPN file. Choose the .conf or .ovpn file from your provider.';
const nameFrom = (file: string) => file.replace(/\.\w+$/, '').slice(0, 60);
/** Where VPN files are dropped or chosen. */
function DropFiles({ many, onFiles, children }: { many: boolean; onFiles: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false), take = (x: FileList | File[] | File | null) => { const l = !x ? [] : x instanceof File ? [x] : [...x]; if (l.length) onFiles(l); };
  const label = many ? 'Choose files' : 'Choose file', accept = '.conf,.ovpn,.txt', button = (p: { onClick: () => void }) => <Button {...p} variant="light" size="compact-sm" leftSection={<IconFileUpload size={14} />}>{label}</Button>;
  return (
    <Box onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
      p="md" style={{ border: `1px dashed ${over ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`, borderRadius: 'var(--mantine-radius-md)' }}>
      <Group justify="space-between">
        <Text size="sm">{children}</Text>
        {many ? <FileButton multiple onChange={take} accept={accept}>{button}</FileButton> : <FileButton onChange={take} accept={accept}>{button}</FileButton>}
      </Group>
    </Box>
  );
}

function LoginSelect({ own, value, error, onChange }: { /** Whether a VPN can have a login that isn't saved. */ own?: boolean; value: string; error?: string; onChange: (login: string) => void }) {
  const s = useStatus(), editor = useEditor();
  return (
    <Group align="flex-end" gap="xs">
      <Select {...info(own ? 'Login' : 'Login for all of them', about.savedLogin)} style={{ flex: '1 1 260px' }} placeholder={s.logins.length ? 'Choose a saved login' : 'No saved logins yet'} data={[...(own ? [{ value: OWN, label: 'Only for this VPN' }] : []), ...s.logins.map((l) => ({ value: l.id, label: `${l.name} (${l.user})` }))]} allowDeselect={false} value={value || (own ? OWN : null)} error={error} onChange={(v) => onChange(!v || v === OWN ? '' : v)} />
      <Button variant="light" onClick={() => editor.open('login', null, onChange)}>New saved login</Button>
    </Group>
  );
}

interface Picked { key: number; file: string; name: string; text: string }
interface Look { room: number; files: { error?: string; type?: Vpn['type']; server?: string; needsAuth?: boolean; warnings?: string[] }[] }
/** Several new VPNs at once, with one saved login for those that need one. */
function VpnFiles({ first, onClose }: { first: File[]; onClose: () => void }) {
  const s = useStatus(), next = useRef(0), started = useRef(false), [list, setList] = useState<Picked[]>([]), [look, setLook] = useState<{ of: string; r: Look } | null>(null);
  const [login, setLogin] = useState(s.logins.length === 1 ? s.logins[0].id : ''), [wrong, setWrong] = useState(''), [saving, setSaving] = useState(false);
  const add = async (files: File[]) => {
    const read = await Promise.all(files.map(async (x) => {
      // A dropped folder can't be read. Neither that nor a file that is too large gets into the list.
      const text = x.size > MAX_FILE ? null : await x.text().catch(() => null);
      return text === null ? x.name : { key: next.current++, file: x.name, name: nameFrom(x.name), text };
    }));
    const lost = read.filter((x) => typeof x === 'string');
    if (lost.length) failed(`${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}. Choose the .conf or .ovpn files themselves, not a folder or a zip file.`, 'Some files can\'t be used');
    setList((l) => [...l, ...read.filter((x) => typeof x !== 'string').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))]);
  };
  useEffect(() => { if (!started.current) { started.current = true; void add(first); } }, []);
  // The gateway looks at the files again whenever one is added or taken out, because two may be the same.
  const now = list.map((x) => x.key).join();
  useEffect(() => {
    let old = false;
    if (list.length) api<Look>('checkProfiles', { files: list.map(({ name, text }) => ({ name, text })) }).then((r) => { if (!old) setLook({ of: now, r }); }, (e) => { if (!old) failed(e); });
    return () => { old = true; };
  }, [now]);
  const known = look?.of === now ? look.r : null, rows = list.map((x, i) => ({ ...x, is: known?.files[i] })), good = rows.filter((x) => x.is && !x.is.error), bad = rows.length - good.length;
  const needs = good.some((x) => x.is!.needsAuth), over = known ? good.length - known.room : 0, unnamed = good.some((x) => !x.name.trim());
  const odd = [...new Set(good.flatMap((x) => x.is!.warnings ?? []))], source = s.speed.sources.find((x) => x.id === s.settings.speed.source);
  const save = async () => {
    if (needs && !login) { setWrong('Choose the login that these VPNs use.'); return; }
    if (unnamed) { failed('Give each VPN a name.', 'Not saved yet'); return; }
    setSaving(true);
    try { await api('addProfiles', { files: good.map(({ name, text }) => ({ name, text })), login: needs ? login : '' }); await refresh(); saved(`${plural(good.length, 'VPN')} added`); if (odd.length) failedNote(odd); onClose(); } catch (e) { failed(e, 'Not saved yet'); } finally { setSaving(false); }
  };
  return (
    <EditorWindow title="New VPNs" dirty={list.length > 0} saving={saving} onSave={() => { if (!known) return; if (!good.length) failed('None of these files can be added.'); else if (over > 0) failed(`Take ${plural(over, 'file')} out first.`); else void save(); }} saveLabel={good.length ? `Add ${plural(good.length, 'VPN')}` : 'Add VPNs'}>
      <Stack gap="sm" maw={716}>
        <DropFiles many onFiles={(x) => void add(x)}>Drop more WireGuard .conf or OpenVPN .ovpn files here</DropFiles>
        {needs && <LoginSelect value={login} error={wrong} onChange={(x) => { setLogin(x); setWrong(''); }} />}
        {needs && good.some((x) => !x.is!.needsAuth) && <Text size="xs" c="dimmed">Files marked "No login needed" don't use it.</Text>}
        {over > 0 && <Alert color="orange" title="Too many VPNs">There is room for {known!.room} more. Take {plural(over, 'file')} out.</Alert>}
        {known && bad > 0 && <Alert color="orange" title={`${plural(bad, 'file')} won't be added`}>The reason is under its name. The others can still be added.</Alert>}
        <Stack gap="xs">
          {[...rows.filter((x) => x.is?.error), ...rows.filter((x) => !x.is?.error)].map((x) => (
            <Group key={x.key} gap="sm" wrap="nowrap" align="flex-start">
              <div style={{ flex: 1, minWidth: 0 }}>
                {x.is?.error ? <Text size="sm" fw={600} truncate>{x.file}</Text> : <TextInput size="xs" aria-label={`Name for ${x.file}`} maxLength={60} value={x.name} onChange={(e) => { const name = e.currentTarget.value; setList((l) => l.map((y) => (y.key === x.key ? { ...y, name } : y))); }} />}
                <Text size="xs" c={x.is?.error ? 'red' : 'dimmed'} mt={2} style={{ overflowWrap: 'anywhere' }}>{!x.is ? 'Looking at the file' : x.is.error ? x.is.error : `${KIND[x.is.type!]}, ${x.is.server}${x.is.needsAuth ? '' : '. No login needed'}`}</Text>
              </div>
              <CloseButton aria-label={`Leave out ${x.file}`} title="Leave this one out" onClick={() => setList((l) => l.filter((y) => y.key !== x.key))} />
            </Group>
          ))}
        </Stack>
        {s.settings.order === 'best' && good.length > 0 && <Text size="xs" c="dimmed">The gateway then tests the speed of every VPN{source?.size ? `, which downloads up to ${source.size} MB for each` : ''}. New ones are in use as soon as they are the best.</Text>}
      </Stack>
    </EditorWindow>
  );
}

function VpnWindow(p: EditorProps) {
  const [files, setFiles] = useState<File[] | null>(null);
  return files ? <VpnFiles first={files} onClose={p.onClose} /> : <VpnEditor {...p} onMany={setFiles} />;
}

function VpnEditor({ id, onClose, onMany }: EditorProps & { onMany: (files: File[]) => void }) {
  const s = useStatus(), old = s.profiles.find((p) => p.id === id), remove = useRemove(), editor = useEditor();
  const [file, setFile] = useState('');
  const f = useForm({ name: old?.name ?? '', text: '', login: old?.login ?? '', user: old?.user ?? '', pass: '', limit: toDraft(old?.limit) }, {
    limit: (d) => limitError(d.limit),
    name: (d) => (d.name.trim() || !old ? '' : 'Give the VPN a name.'),
    text: (d) => (d.text.trim() || old ? '' : 'Choose a VPN file, or paste its contents.'),
    user: (d) => (needs(d.text) && !d.login && !d.user ? 'Enter the username from your VPN provider.' : ''),
    pass: (d) => (needs(d.text) && !d.login && !d.pass && !old?.needsAuth ? 'Enter the password from your VPN provider.' : ''),
  });
  const needs = (text: string) => (text ? wantsLogin(text) : !!old?.needsAuth);
  const take = async (files: File[]) => {
    if (files.length > 1) return old ? failed('Choose one file. It replaces the saved one.') : onMany(files);
    const x = files[0]; if (x.size > MAX_FILE) return failed(tooLarge);
    const text = await x.text().catch(() => null); if (text === null) return failed('That can\'t be read. Choose the .conf or .ovpn file itself, not a folder.');
    setFile(x.name); f.set({ text, ...(f.d.name ? {} : { name: nameFrom(x.name) }) });
  };
  const save = async () => {
    const ok = await f.save(async (d) => {
      const r = await api<{ warnings: string[]; reconnecting?: boolean }>(old ? 'editProfile' : 'addProfile', { ...d, limit: toLimit(d.limit), ...(old ? { id } : {}) });
      await refresh();
      saved(r.reconnecting ? 'Saved. The VPN is reconnecting' : 'Saved');
      const odd = r.warnings.filter((w) => d.text && w);
      if (odd.length) failedNote(odd);
    });
    if (ok) onClose();
  };
  const share = () => act(async () => { const r = await api<{ id: string }>('addLogin', { copy: id }); await refresh(); editor.open('login', r.id); }, 'Login saved. Choose the other VPNs that use it');
  if (id && !old) return <EditorWindow title="VPN not found"><Text size="sm">This VPN has been deleted.</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : 'New VPN')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove([old])) onClose(); }}>Delete</Button>}>
      <Stack gap="sm" maw={716}>
        {old && <Text size="sm" c="dimmed">{KIND[old.type]} to {old.server}, port {old.port} ({old.proto.toUpperCase()}). The saved file isn't shown, because it holds your keys.</Text>}
        <TextInput label="Name" description={old ? undefined : 'Left blank, the server\'s name is used.'} maxLength={60} data-autofocus {...f.text('name')} />
        <DropFiles many={!old} onFiles={(x) => void take(x)}>{file ? <>Chosen: <b>{file}</b></> : old ? 'Drop a new file here to replace the saved one' : 'Drop WireGuard .conf or OpenVPN .ovpn files here, one or many'}</DropFiles>
        <Textarea {...info(old ? 'New file contents' : 'File contents', about.vpnFile)} description={old ? 'Leave blank to keep the saved file.' : 'Filled in from the file, or paste it here.'} autosize minRows={4} maxRows={12} spellCheck={false} styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }} {...f.text('text')} />
        {needs(f.d.text) && <LoginSelect own value={f.d.login} error={f.errors.login} onChange={(login) => f.set({ login })} />}
        {needs(f.d.text) && !f.d.login && (
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput label="VPN username" autoComplete="off" {...f.text('user')} />
            <PasswordInput label="VPN password" autoComplete="new-password" description={old?.needsAuth ? 'Leave blank to keep the saved one.' : undefined} {...f.text('pass')} />
          </SimpleGrid>
        )}
        <LimitFields kind="vpn" id={id} name={old?.name ?? ''} limit={old?.limit} quota={old?.quota} draft={f.d.limit} set={(limit) => f.set({ limit })} error={f.errors.limit} />
        {old?.needsAuth && !old.login && !f.dirty && <Group gap="xs"><Button variant="light" size="compact-sm" onClick={() => void share()}>Share this login</Button><Text size="xs" c="dimmed">Saves it so that your other VPNs can use it too.</Text></Group>}
      </Stack>
    </EditorWindow>
  );
}
const failedNote = (list: string[]) => failed(list.join('. '), 'Some lines in the file were left out');
registerEditor('vpn', VpnWindow);

function Result({ v, connected }: { v: Vpn; connected: boolean }) {
  if (!v.enabled) return <Badge variant="light" tt="none" color="gray">Off</Badge>;
  if (v.quota?.full) return <Tooltip label={`It isn't used until its next period starts: ${time(v.quota.to)}`} multiline maw={320} events={{ hover: true, focus: true, touch: true }}><Badge variant="light" tt="none" color="orange" tabIndex={0}>Limit reached</Badge></Tooltip>;
  if (v.current) return <Badge variant="light" tt="none" color={connected ? 'green' : 'yellow'}>{connected ? 'In use' : 'Connecting'}</Badge>;
  if (v.result && !v.result.ok) return <Tooltip label={v.result.error} multiline maw={320} events={{ hover: true, focus: true, touch: true }}><Badge variant="light" tt="none" color="red" tabIndex={0}>Failed</Badge></Tooltip>;
  return <Badge variant="light" tt="none" color={v.result ? 'blue' : 'gray'}>{v.result ? 'Ready' : 'Not tried yet'}</Badge>;
}

/** What moved a VPN down while the gateway chooses. Its speed is shown beside it. */
function reason(r?: Status['ranking'][number]) {
  if (!r) return '';
  return [r.failing ? 'Failed recently' : r.mbps ? '' : 'Not tested yet', r.drops ? `Dropped ${plural(r.drops, 'time')} this week` : ''].filter(Boolean).join('. ');
}

function Row({ v, i, n, move, connected, ticked, onTick }: { v: Vpn; ticked: boolean; onTick: (on: boolean) => void; i: number; n: number; /** Left out when the gateway chooses the order. */ move?: (from: number, to: number) => void; connected: boolean }) {
  const drag = useSortable({ id: v.id, disabled: !move }), editor = useEditor(), remove = useRemove(), s = useStatus();
  const testing = s.speed.running === v.name, speed = v.speed, rank = s.ranking.find((r) => r.id === v.id), why = reason(rank), usual = move ? speed?.usual : rank?.mbps;
  const turn = (on: boolean) => act(async () => { await api('enableProfile', { id: v.id, on }); await refresh(); });
  return (
    <Card ref={drag.setNodeRef} withBorder padding="sm" style={{ transform: CSS.Translate.toString(drag.transform), transition: drag.transition, zIndex: drag.isDragging ? 1 : undefined, position: 'relative', opacity: drag.isDragging ? .8 : 1 }}>
      <Group gap="sm" justify="space-between">
        <Group gap="xs" wrap="nowrap" style={{ flex: '1 1 260px', minWidth: 0 }}>
          <Checkbox size="xs" checked={ticked} aria-label={`Select ${v.name}`} onChange={(e) => onTick(e.currentTarget.checked)} />
          {move && <ActionIcon variant="subtle" color="gray" {...drag.attributes} {...drag.listeners} ref={drag.setActivatorNodeRef} aria-label={`Drag ${v.name} to another place`} style={{ cursor: 'grab', touchAction: 'none' }}><IconGripVertical size={16} /></ActionIcon>}
          <Text size="sm" c="dimmed" w={18} ta="right">{i + 1}</Text>
          <Switch checked={v.enabled} disabled={s.tests.running} aria-label={`Use ${v.name}`} title={v.enabled ? 'Switch off. It keeps its place in the list' : 'Switch on'} onChange={(e) => void turn(e.currentTarget.checked)} />
          <div style={{ minWidth: 0, opacity: v.enabled ? 1 : .6 }}><Text fw={600} truncate>{v.name}</Text><Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{KIND[v.type]}, {v.server}</Text>{!move && why && <Text size="xs" c="dimmed">{why}</Text>}</div>
        </Group>
        <Group gap="lg" style={{ flex: '2 1 300px' }}>
          <Box miw={96}>{s.spare?.id === v.id && s.spare.state === 'ready' ? <Badge variant="light" tt="none" color="blue">Hot spare</Badge> : <Result v={v} connected={connected} />}{v.enabled && v.result && !v.current && <Text size="xs" c="dimmed">{ago(v.result.t)}</Text>}{v.current && v.exit && <Text size="xs" c="dimmed">{v.exit}</Text>}</Box>
          <Box miw={110} fz="sm"><Two sub={testing ? 'Testing now' : speed?.error ? speed.error : usual ? `Usually ${usual} Mbps` : speed?.ms ? `${speed.ms} ms delay` : 'No speed test yet'}>{speed?.error ? 'Speed test failed' : speed?.mbps ? `${speed.mbps} Mbps` : 'Speed unknown'}</Two></Box>
          <Box miw={90} fz="sm"><Two sub={`${size(v.tx)} up`}>{size(v.rx)} down</Two><QuotaBar limit={v.limit} quota={v.quota} /></Box>
          <Box miw={90} fz="sm"><Two sub="in use">{duration(v.ms)}</Two></Box>
        </Group>
        <Group gap={4} wrap="nowrap" ml="auto">
          {move && <><ActionIcon variant="subtle" disabled={!i} bg="transparent" bd="none" onClick={() => move(i, i - 1)} aria-label={`Move ${v.name} up`}><IconArrowUp size={16} /></ActionIcon>
          <ActionIcon variant="subtle" disabled={i === n - 1} bg="transparent" bd="none" onClick={() => move(i, i + 1)} aria-label={`Move ${v.name} down`}><IconArrowDown size={16} /></ActionIcon></>}
          <Button size="compact-sm" variant="light" onClick={() => editor.open('vpn', v.id)}>Edit</Button>
          <Menu position="bottom-end">
            <Menu.Target><ActionIcon variant="subtle" aria-label={`More actions for ${v.name}`}><IconDotsVertical size={16} /></ActionIcon></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => editor.open('vpnstats', v.id)}>Statistics</Menu.Item>
              <Menu.Item disabled={!!noSpeedTest(s) || v.quota?.full} title={noSpeedTest(s) || undefined} onClick={() => void act(async () => { await api('speedNow', { id: v.id }); await refresh(); })}>Test speed</Menu.Item>
              <Menu.Item disabled={!s.enabled || !v.enabled || v.quota?.full || v.current || s.tests.running} onClick={() => void act(async () => { await api('use', { id: v.id }); await refresh(); })}>Use now</Menu.Item>
              <Menu.Item color="red" onClick={() => void remove([v])}>Delete</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>
    </Card>
  );
}

/** Closes every tunnel at once, and keeps them closed until it is switched on again. */
export function AllVpns() {
  const s = useStatus(), turn = (on: boolean) => act(async () => { await api(on ? 'connect' : 'disconnect'); await refresh(); });
  return <Switch label="All VPNs" title={s.enabled ? 'Switch off to close every tunnel. Clients then have no internet' : 'Switch on to connect again'} checked={s.enabled} onChange={(e) => void turn(e.currentTarget.checked)} style={{ flexShrink: 0 }} />;
}

const ORDERS = [{ value: 'best', label: 'Best connection' }, { value: 'mine', label: 'My order' }];
/** Which VPN to use, and whether the next one waits connected. */
function Choice() {
  const s = useStatus(), best = s.settings.order === 'best', set = (part: Partial<Settings>) => void act(() => saveSettings(() => part));
  return (
    <Card withBorder>
      <Stack gap="sm">
        <div>
          <SegmentedControl aria-label="Which VPN to use" data={ORDERS} value={s.settings.order} onChange={(v) => set({ order: v as Settings['order'] })} />
          <Text size="sm" c="dimmed" mt={6}>{best ? 'The gateway tests the speed of your VPNs and uses the best one. VPNs that keep dropping move down.' : 'Tried from top to bottom. If one stops working, the next takes over.'}{s.failback && ` ${backText(s.failback)}`}</Text>
          {s.failback?.state === 'picked' && <Button mt="xs" size="compact-sm" variant="light" onClick={() => void act(async () => { await api('auto'); await refresh(); }, 'The gateway chooses again')}>Let the gateway choose again</Button>}
        </div>
        <div>
          <Group gap={4} wrap="nowrap"><Switch label="Keep the next VPN connected (hot spare)" checked={s.settings.spare} onChange={(e) => set({ spare: e.currentTarget.checked })} /><Info text={about.spare} /></Group>
          {s.spare && <Text size="sm" c="dimmed" mt={6}>{s.state !== 'connected' ? 'It connects once a VPN is in use.' : s.spare.state === 'none' ? s.spare.error ? `None right now. ${s.spare.error}.` : 'None right now. It needs a second VPN that works, on another server.' : `${spareText(s.spare)}.`}</Text>}
        </div>
      </Stack>
    </Card>
  );
}

export function Vpns() {
  const s = useStatus(), editor = useEditor(), remove = useRemove(), [ids, setIds] = useState<string[] | null>(null), [ticked, setTicked] = useState<string[]>([]);
  const known = s.profiles.map((p) => p.id).join();
  useEffect(() => { setIds(null); }, [known]); // the gateway's own order wins as soon as it is known
  const best = s.settings.order === 'best', place = (p: Vpn) => { const n = s.ranking.findIndex((r) => r.id === p.id); return n < 0 ? s.profiles.length : n; };
  const list = best ? [...s.profiles].sort((a, b) => place(a) - place(b)) : ids ? ids.flatMap((id) => s.profiles.find((p) => p.id === id) ?? []) : s.profiles;
  const chosen = list.filter((p) => ticked.includes(p.id)), all = chosen.length === list.length;
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const move = async (from: number, to: number) => {
    if (from < 0 || to < 0 || from === to) return;
    const next = arrayMove(list.map((p) => p.id), from, to); setIds(next);
    if (await act(async () => { await api('orderProfiles', { ids: next }); await refresh(); })) return;
    setIds(null);
  };
  const dropped = (e: DragEndEvent) => { if (e.over) void move(list.findIndex((p) => p.id === e.active.id), list.findIndex((p) => p.id === e.over!.id)); };
  return (
    <Stack>
      {!s.enabled && <Alert color="orange" title="All VPNs are switched off">Every tunnel is closed and clients have no internet. Nothing connects until you switch All VPNs on.</Alert>}
      <Choice />
      <Group justify="space-between"><Text size="sm" c="dimmed">{best ? 'Best first. ' : ''}One that is switched off or at its data limit is passed over.</Text><Group><AllVpns /><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open('vpn', null)}>Add VPNs</Button></Group></Group>
      {!list.length && <Card withBorder><Text size="sm" c="dimmed" ta="center" py="md">No VPN yet. Add one or more files from your VPN provider to get started.</Text></Card>}
      {list.length > 0 && (
        <Group gap="md" mih={26} px="sm">
          <Checkbox size="xs" label={chosen.length ? `${chosen.length} selected` : 'Select all'} aria-label="Select all" checked={all} indeterminate={!all && chosen.length > 0} onChange={() => setTicked(all ? [] : list.map((p) => p.id))} />
          {chosen.length > 0 && <Group gap="xs"><Button size="compact-sm" variant="light" color="red" onClick={() => void remove(chosen)}>Delete</Button><Button size="compact-sm" variant="subtle" onClick={() => setTicked([])}>Clear selection</Button></Group>}
        </Group>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dropped}>
        <SortableContext items={list.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <Stack gap="xs">{list.map((v, i) => <Row key={v.id} v={v} i={i} n={list.length} move={best ? undefined : (a, b) => void move(a, b)} connected={s.state === 'connected'} ticked={ticked.includes(v.id)} onTick={(on) => setTicked((t) => (on ? [...t, v.id] : t.filter((x) => x !== v.id)))} />)}</Stack>
        </SortableContext>
      </DndContext>
    </Stack>
  );
}
