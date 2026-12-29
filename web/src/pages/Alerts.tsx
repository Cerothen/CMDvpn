import { Anchor, Button, Checkbox, Group, Loader, NumberInput, PasswordInput, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useEffect, useMemo, useState } from 'react';
import { api, refresh, useStatus, type Alert, type AlertField, type AlertForm } from '../app/api';
import { Trans } from 'react-i18next';
import { agoMid } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { EditorWindow, registerEditor, type EditorProps } from '../kit/EditorStack';
import { act, failed, saved, useForm } from '../kit/form';
import { info } from '../help/help';
import { Two } from '../kit/parts';
import { t } from '../i18n';
import { say } from '../app/gateway';
import { Option } from '../kit/Option';
import { ItemList } from '../kit/ItemList';

const EVENTS = (): { id: string; label: string; short: string; text: string }[] => [
  { id: 'leak', label: t('alerts.aLeakIsCaught'), short: t('alerts.leaks'), text: t('alerts.theLeakWatchOrA') },
  { id: 'down', label: t('alerts.allVpnsAreDown'), short: t('alerts.vpnsDown'), text: t('alerts.noVpnWorksSoClients') },
  { id: 'switch', label: t('alerts.theVpnSwitches'), short: t('alerts.switches'), text: t('alerts.theGatewayWentToAnother') },
  { id: 'device', label: t('alerts.aNewDeviceIsWaiting'), short: t('alerts.newDevices'), text: t('alerts.onceForEachDevice') },
  { id: 'update', label: t('alerts.aNewVersionIsOut'), short: t('alerts.updates'), text: t('alerts.onceForEachVersionAlso') },
];

// The forms come from the gateway and stay the same until the page is loaded again.
let forms: AlertForm[] = [];
function useForms() {
  const [list, setList] = useState(forms);
  useEffect(() => { if (!forms.length) api<{ forms: AlertForm[] }>('alertForms').then((r) => { forms = r.forms; setList(forms); }, failed); }, []);
  return useMemo(() => list.map((x) => ({ ...x, name: say(x.name), fields: x.fields.map((y) => ({ ...y, label: say(y.label), about: y.about && say(y.about), need: y.need && say(y.need), options: y.options?.map(([id, name]): [string, string] => [id, say(name)]) })) })), [list]);
}

const test = (a: Alert) => act(async () => { try { await api('testAlert', { id: a.id }); } finally { await refresh(); } }, t('alerts.testSentTo', { name: a.name }));
function useRemove() {
  const confirm = useConfirm();
  return async (a: Alert) => {
    const ok = await confirm({ title: t('alerts.deleteTheAlert', { name: a.name }), body: a.waiting ? t('alerts.dropped', { count: a.waiting }) : t('alerts.nothingIsSentThereAny'), confirmLabel: t('common.delete'), danger: true });
    return ok && act(async () => { await api('removeAlert', { id: a.id }); await refresh(); }, t('common.deleted'));
  };
}

type Values = Record<string, unknown> & { name: string; kind: string; events: string[]; forget: string[] };

function Form({ old, list, onClose, onSaved }: { old?: Alert; list: AlertForm[] } & Omit<EditorProps, 'id'>) {
  const remove = useRemove(), [testing, setTesting] = useState(false);
  const fieldsOf = (kind: string) => list.find((x) => x.id === kind)?.fields ?? [];
  const blank = (kind: string) => Object.fromEntries(fieldsOf(kind).map((x) => [x.key, (old?.kind === kind ? old.fields[x.key] : undefined) ?? x.start ?? (x.type === 'yes' ? false : '')]));
  const isKept = (d: Values, x: AlertField) => old?.kind === d.kind && old.kept.includes(x.key) && !d.forget.includes(x.key);
  const start: Values = { name: old?.name ?? '', events: old?.events ?? EVENTS().map((e) => e.id), forget: [], ...blank(old?.kind ?? list[0].id), kind: old?.kind ?? list[0].id };
  const needed = (key: string) => (d: Values) => { const x = fieldsOf(d.kind).find((f) => f.key === key); return x?.need && !x.optional && !String(d[key] ?? '').trim() && !isKept(d, x) ? x.need : ''; };
  const f = useForm<Values>(start, {
    name: (d) => (d.name.trim() ? '' : t('alerts.giveTheAlertAName')),
    events: (d) => (d.events.length ? '' : t('alerts.chooseAtLeastOneThing')),
    ...Object.fromEntries(list.flatMap((k) => k.fields).map((x) => [x.key, needed(x.key)])),
  });
  const save = async () => {
    let made = '';
    const ok = await f.save(async ({ name, kind, events, forget, ...rest }) => {
      const r = await api<{ id: string }>('saveAlert', { ...(old ? { id: old.id } : {}), name, kind, events, forget, fields: Object.fromEntries(fieldsOf(kind).map((x) => [x.key, rest[x.key]])) });
      made = r.id; await refresh();
    });
    if (ok) { saved(old ? t('common.saved') : t('alerts.savedSendATestFrom')); if (!old) onSaved?.(made); onClose(); }
  };
  const field = (x: AlertField) => {
    const label = x.about ? info(x.label, x.about) : { label: x.label };
    if (x.type === 'yes') return <Checkbox key={x.key} label={x.about ? info(x.label, x.about).label : x.label} checked={f.d[x.key] === true} onChange={(e) => f.set({ [x.key]: e.currentTarget.checked })} />;
    if (x.type === 'choice') return <Select key={x.key} {...label} allowDeselect={false} data={x.options!.map(([value, name]) => ({ value, label: name }))} value={String(f.d[x.key])} error={f.errors[x.key]} onChange={(v) => f.set({ [x.key]: v, ...(x.key === 'mode' && 'port' in f.d ? { port: { starttls: 587, ssl: 465, insecure: 25 }[v!] } : {}) })} />;
    if (x.type === 'number') return <NumberInput key={x.key} {...label} allowDecimal={false} min={1} max={65535} value={f.d[x.key] as number} error={f.errors[x.key]} onChange={(v) => f.set({ [x.key]: v })} />;
    if (x.type === 'text') return <TextInput key={x.key} {...label} description={x.optional ? t('alerts.optional') : undefined} placeholder={x.placeholder} autoComplete="off" {...f.text(x.key)} />;
    const kept = isKept(f.d, x), had = old?.kind === f.d.kind && old.kept.includes(x.key);
    return (
      <Stack key={x.key} gap={6}>
        <PasswordInput {...label} description={kept ? t('common.leaveBlankToKeepThe') : x.optional ? t('alerts.optional') : undefined} placeholder={kept ? undefined : x.placeholder} autoComplete="new-password" {...f.text(x.key)} />
        {had && x.optional && <Checkbox size="xs" label={t('alerts.removeTheSavedOne')} checked={f.d.forget.includes(x.key)} onChange={(e) => f.set({ forget: e.currentTarget.checked ? [...f.d.forget, x.key] : f.d.forget.filter((k) => k !== x.key) })} />}
        {x.link && <Text size="xs" c="dimmed"><Trans i18nKey="alerts.seeList" components={{ a: <Anchor inherit href={x.link} target="_blank" rel="noreferrer" /> }} /></Text>}
      </Stack>
    );
  };
  return (
    <EditorWindow title={f.d.name || (old ? old.name : t('alerts.newAlert'))} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Group gap="xs"><Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>{t('common.delete')}</Button><Button variant="light" disabled={f.dirty} loading={testing} onClick={async () => { setTesting(true); await test(old); setTesting(false); }}>{t('alerts.sendTest')}</Button></Group>}>
      <Stack gap="md" maw={716}>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label={t('common.name')} placeholder={t('alerts.myPhone')} maxLength={60} data-autofocus {...f.text('name')} />
          <Option id="service"><Select {...info(t('alerts.service'), t('about.alertKind'))} searchable allowDeselect={false} data={list.map((x) => ({ value: x.id, label: x.name }))} value={f.d.kind} error={f.errors.kind} onChange={(kind) => { if (kind) f.set({ ...blank(kind), kind, forget: [] }); }} /></Option>
        </SimpleGrid>
        {fieldsOf(f.d.kind).map(field)}
        <Option id="events"><Checkbox.Group label={t('alerts.tellMeWhen')} value={f.d.events} error={f.errors.events} onChange={(events) => f.set({ events })}>
          <Stack gap="xs" mt="xs">{EVENTS().map((e) => <Checkbox key={e.id} value={e.id} label={e.label} description={e.text} />)}</Stack>
        </Checkbox.Group></Option>
      </Stack>
    </EditorWindow>
  );
}
function AlertEditor({ id, ...rest }: EditorProps) {
  const old = useStatus().alerts.find((a) => a.id === id), list = useForms();
  if (id && !old) return <EditorWindow title={t('alerts.alertNotFound')}><Text size="sm">{t('alerts.thisAlertHasBeenDeleted')}</Text></EditorWindow>;
  if (!list.length) return <EditorWindow title={old?.name ?? t('alerts.newAlert')}><Loader size="sm" /></EditorWindow>;
  return <Form old={old} list={list} {...rest} />;
}
registerEditor('alert', AlertEditor);

function Result({ a }: { a: Alert }) {
  const waiting = a.waiting ? t(a.last?.error || a.home ? 'alerts.waiting' : 'alerts.waitingForVpn', { count: a.waiting }) : undefined;
  if (!a.last) return <Two sub={waiting}>{t('alerts.nothingSentYet')}</Two>;
  if (a.last.error) return <Two sub={<span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{say(a.last.error)}{waiting && `. ${waiting}`}</span>}><Text inherit c="red">{t('alerts.failed', { t: agoMid(a.last.t) })}</Text></Two>;
  return <Two sub={waiting}>{t('alerts.sent', { t: agoMid(a.last.t) })}</Two>;
}

export function Alerts() {
  const s = useStatus(), remove = useRemove(), list = useForms();
  const kind = (a: Alert) => list.find((x) => x.id === a.kind)?.name ?? a.kind;
  return (
    <ItemList kind="alert" text={t('alerts.messagesToYourPhoneChat')} rows={s.alerts} empty={t('alerts.noAlertsYetYouOnly')} onRemove={(a) => void remove(a)} actions={[{ label: t('alerts.sendTest'), onClick: (a) => void test(a) }]}
        columns={[
          { key: 'name', title: t('common.name'), card: 'title', value: (a) => a.name },
          { key: 'kind', title: t('alerts.service'), card: 'line', value: kind, render: (a) => <Two sub={a.place && a.place !== kind(a) ? <span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{a.place}</span> : undefined}>{kind(a)}</Two> },
          { key: 'events', title: t('alerts.tellsYouAbout'), card: 'line', value: (a) => (a.events.length === EVENTS().length ? t('alerts.everything') : EVENTS().filter((e) => a.events.includes(e.id)).map((e) => e.short).join(', ')) },
          { key: 'way', title: t('alerts.reached'), card: 'line', value: (a) => (a.home ? t('alerts.directlyAtHome') : t('alerts.throughTheVpn')) },
          { key: 'last', title: t('alerts.lastMessage'), card: 'line', value: (a) => a.last?.t ?? 0, render: (a) => <Result a={a} /> },
          { key: 'on', title: t('common.on'), card: 'badge', value: (a) => (a.enabled ? t('common.on') : t('common.off')), render: (a) => <span onClick={(e) => e.stopPropagation()}><Switch checked={a.enabled} aria-label={t('alerts.sendAlertsTo', { name: a.name })} onChange={(e) => { const on = e.currentTarget.checked; void act(async () => { await api('enableAlert', { id: a.id, on }); await refresh(); }); }} /></span> },
        ]} />
  );
}
