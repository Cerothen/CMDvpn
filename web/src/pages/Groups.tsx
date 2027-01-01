import { Badge, Button, Fieldset, Group, SegmentedControl, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import { api, refresh, useStatus, type By, type Client, type Status, type VpnGroup } from '../app/api';
import { say } from '../app/gateway';
import { usesOf } from '../app/items';
import { Info, info } from '../help/help';
import { useConfirm } from '../kit/Confirm';
import { EditorWindow, registerEditor, type EditorProps } from '../kit/EditorStack';
import { act, saved, useForm } from '../kit/form';
import { ItemList } from '../kit/ItemList';
import { LinkList, PickLink, type Choice } from '../kit/Links';
import { Option } from '../kit/Option';
import { Two } from '../kit/parts';
import { t } from '../i18n';

export const groupChoices = (s: Status): Choice[] => s.groups.map((g) => ({ value: g.id, label: g.name, hint: t('n.vpn', { count: g.vpns.length }) }));
export const vpnChoices = (s: Status): Choice[] => s.profiles.map((p) => ({ value: p.id, label: p.name, hint: p.enabled ? undefined : t('common.off') }));
const nameOf = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? '…';

/** What makes a VPN the best one. */
export function ByPick({ value, onChange }: { value: By; onChange: (by: By) => void }) {
  return (
    <div><Group gap={4} mb={4}><Text size="sm" fw={500}>{t('groups.bestBy')}</Text><Info text={t('about.bestBy')} /></Group>
      <SegmentedControl aria-label={t('groups.bestBy')} data={[{ value: 'speed', label: t('common.speed') }, { value: 'ping', label: t('groups.ping') }, { value: 'both', label: t('groups.both') }]} value={value} onChange={(v) => onChange(v as By)} /></div>
  );
}

/** What a group is doing. One that only the default uses does what the default does. */
function stateOf(s: Status, g: VpnGroup): { word: string; color: string; sub: string } {
  const own = g.state !== 'idle', used = s.settings.use === g.id;
  const state = own ? g.state : !used ? 'idle' : s.state === 'down' || s.state === 'stopped' ? 'blocked' : s.state, vpn = own ? g.vpn : s.current, error = own ? g.error : s.error;
  if (state === 'idle') return { word: t('map.notInUse'), color: 'gray', sub: '' };
  if (!s.enabled) return { word: t('state.vpnOff'), color: 'gray', sub: '' };
  if (state === 'connected') return { word: t('common.connected'), color: 'green', sub: [nameOf(s.profiles, vpn), g.standby && t('state.ready', { name: nameOf(s.profiles, g.standby) })].filter(Boolean).join('. ') };
  return state === 'connecting' ? { word: t('common.connecting'), color: 'yellow', sub: '' } : { word: t('map.blocked'), color: 'red', sub: say(error) };
}

function useRemove() {
  const confirm = useConfirm(), s = useStatus();
  return async (g: VpnGroup) => {
    // While something uses it, the gateway refuses and says what.
    const free = !usesOf(s, 'group', g.id).length && s.settings.use !== g.id;
    if (free && !(await confirm({ title: t('groups.deleteTheGroup', { name: g.name }), body: t('groups.itsVpnsStay'), confirmLabel: t('common.delete'), danger: true }))) return false;
    return act(async () => { await api('removeGroup', { id: g.id }); await refresh(); }, t('common.deleted'));
  };
}

function GroupEditor({ id, onClose, onSaved }: EditorProps) {
  const s = useStatus(), old = s.groups.find((g) => g.id === id), remove = useRemove();
  const f = useForm({ name: old?.name ?? '', vpns: old?.vpns ?? [] as string[], order: old?.order ?? 'mine' as VpnGroup['order'], by: old?.by ?? 'speed' as By, spare: old?.spare ?? false }, { name: (d) => (d.name.trim() ? '' : t('groups.giveTheGroupAName')) });
  const mine = f.d.order === 'mine';
  const save = async () => {
    let made = '';
    const ok = await f.save(async (d) => {
      const r = await api<{ id: string; reconnecting: boolean }>('saveGroup', { ...d, ...(old ? { id } : {}) });
      made = r.id; await refresh(); saved(r.reconnecting ? t('common.savedTheVpnIsReconnecting') : t('common.saved'));
    });
    if (ok) { if (!old) onSaved?.(made); onClose(); }
  };
  if (id && !old) return <EditorWindow title={t('groups.groupNotFound')}><Text size="sm">{t('groups.thisGroupHasBeenDeleted')}</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : t('kind.group.new'))} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>{t('common.delete')}</Button>}>
      <Stack gap="sm" maw={716}>
        <TextInput label={t('common.name')} placeholder={t('groups.suchAs')} maxLength={60} data-autofocus {...f.text('name')} />
        <Option id="order">
          <SegmentedControl aria-label={t('vpns.whichVpnToUse')} data={[{ value: 'mine', label: t('vpns.myOrder') }, { value: 'best', label: t('vpns.bestConnection') }]} value={f.d.order} onChange={(v) => f.set({ order: v as VpnGroup['order'] })} />
          <Text size="sm" c="dimmed" mt={6}>{mine ? t('vpns.triedFromTopToBottom') : t('groups.theBestOneIsUsed')}</Text>
        </Option>
        {!mine && <ByPick value={f.d.by} onChange={(by) => f.set({ by })} />}
        <Option id="groupVpns"><Fieldset legend={t('kind.vpn.many')}>
          <LinkList kind="vpn" ordered={mine} options={vpnChoices(s)} value={f.d.vpns} onChange={(vpns) => f.set({ vpns })} empty={t('groups.withoutVpnsItsClientsAre')} />
          {f.errors.vpns && <Text size="xs" c="red">{f.errors.vpns}</Text>}
        </Fieldset></Option>
        <Option id="spare"><Group gap={4} wrap="nowrap"><Switch label={t('vpns.keepTheNextVpnConnected')} checked={f.d.spare} onChange={(e) => f.set({ spare: e.currentTarget.checked })} /><Info text={t('about.groupSpare')} /></Group></Option>
      </Stack>
    </EditorWindow>
  );
}
registerEditor('group', GroupEditor);

export function Groups() {
  const s = useStatus(), remove = useRemove();
  return (
    <ItemList kind="group" text={t('groups.aGroupIsAChoice')} rows={s.groups} empty={t('groups.noGroupsYet')} uses={(g) => usesOf(s, 'group', g.id)} onRemove={(g) => void remove(g)}
      columns={[
        { key: 'name', title: t('common.name'), card: 'title', value: (g) => g.name, render: (g) => <Group gap="xs" wrap="nowrap">{g.name}{s.settings.use === g.id && <Badge variant="light" tt="none">{t('groups.default')}</Badge>}</Group> },
        { key: 'state', title: t('tabs.status'), card: 'badge', filter: 'select', value: (g) => stateOf(s, g).word, render: (g) => { const x = stateOf(s, g); return <Two sub={x.sub || undefined}><Badge variant="light" tt="none" color={x.color}>{x.word}</Badge></Two>; } },
        { key: 'order', title: t('vpns.whichVpnToUse'), card: 'line', value: (g) => (g.order === 'mine' ? t('vpns.myOrder') : t('vpns.bestConnection')) },
        { key: 'vpns', title: t('kind.vpn.many'), card: 'line', value: (g) => g.vpns.length },
      ]} />
  );
}

/** "g:" or "v:" without an id: chosen which of the two, but not yet which one. */
export const viaError = (via: string) => (via === 'g:' ? t('groups.chooseAGroup') : via === 'v:' ? t('groups.chooseAVpn') : '');
/** Which VPNs a client may use: the default, a group, or a single one. */
export function ViaPick({ value, error, onChange }: { value: string; error?: string; onChange: (via: string) => void }) {
  const s = useStatus(), how = value.slice(0, 2), id = value.slice(2), [was, setWas] = useState<Record<string, string>>({ [how]: value });
  const turn = (to: string) => { setWas((x) => ({ ...x, [how]: value })); onChange(to ? was[to] ?? to : ''); };
  const text = how === 'g:' ? t('groups.onlyTheVpnsOfThe') : how === 'v:' ? t('groups.onlyThisVpn') : s.settings.use ? t('groups.theDefaultUses', { name: nameOf(s.groups, s.settings.use) }) : t('groups.theDefaultIsEveryVpn');
  return (
    <Option id="via"><Fieldset legend={<Group gap={4}>{t('groups.vpnsItMayUse')}<Info text={t('about.via')} /></Group>}>
      <SegmentedControl aria-label={t('groups.vpnsItMayUse')} mb="xs" data={[{ value: '', label: t('groups.default') }, { value: 'g:', label: t('groups.aGroup') }, { value: 'v:', label: t('groups.oneVpn') }]} value={how} onChange={turn} />
      {how && <PickLink kind={how === 'g:' ? 'group' : 'vpn'} aria-label={how === 'g:' ? t('groups.aGroup') : t('groups.oneVpn')} placeholder={how === 'g:' ? t('groups.chooseAGroup') : t('groups.chooseAVpn')} options={how === 'g:' ? groupChoices(s) : vpnChoices(s)} value={id} error={error} onChange={(x) => onChange(how + x)} />}
      <Text size="xs" c="dimmed" mt={how ? 6 : 0}>{text}</Text>
    </Fieldset></Option>
  );
}
export const viaText = (s: Status, via: string) => (!via ? t('groups.default') : via.startsWith('g:') ? nameOf(s.groups, via.slice(2)) : t('groups.only', { name: nameOf(s.profiles, via.slice(2)) }));
/** Where a client's traffic goes now. */
export function Path({ s, c }: { s: Status; c: Client }) {
  const p = c.path, blocked = p.state === 'blocked';
  return <Two sub={p.state === 'off' ? undefined : blocked ? <Text span inherit c="red">{t('map.blocked')}</Text> : p.state === 'connecting' ? t('common.connecting') : nameOf(s.profiles, p.vpn)}>{viaText(s, c.via)}</Two>;
}

/** The VPNs of several clients at once. The id holds theirs, with commas between. */
function ClientBulk({ id, onClose }: EditorProps) {
  const s = useStatus(), list = s.clients.filter((c) => id?.split(',').includes(c.id)), n = list.length, same = list.every((c) => c.via === list[0].via);
  const f = useForm({ via: same && n ? list[0].via : '' }, { via: (d) => viaError(d.via) });
  const save = async () => {
    if (await f.save(async (d) => { await api('bindClients', { ids: list.map((c) => c.id), via: d.via }); await refresh(); saved(t('groups.clientsChanged', { count: n })); })) onClose();
  };
  return (
    <EditorWindow title={t('groups.vpnsOfClients', { count: n })} dirty={n > 0 && (f.dirty || !same)} saving={f.saving} onSave={() => void save()}>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{[list.slice(0, 10).map((c) => c.name).join(', '), n > 10 ? t('statistics.andMore', { n: n - 10 }) : ''].filter(Boolean).join(' ')}</Text>
        <ViaPick value={f.d.via} error={f.errors.via} onChange={(via) => f.set({ via })} />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('clientbulk', ClientBulk);

/** The VPNs that the clients without a choice of their own use. */
export function DefaultGroup({ onChange }: { onChange: (use: string) => void }) {
  const s = useStatus();
  return <Option id="use"><PickLink kind="group" {...info(t('groups.vpnsOfTheDefault'), t('about.use'))} none={t('map.everyVpn')} options={groupChoices(s)} value={s.settings.use} onChange={onChange} /></Option>;
}
