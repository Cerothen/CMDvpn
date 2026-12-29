import { Button, Fieldset, PasswordInput, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { api, refresh, useStatus, type SavedLogin } from '../app/api';
import { usesOf } from '../app/items';
import { useConfirm } from '../kit/Confirm';
import { EditorWindow, registerEditor, type EditorProps } from '../kit/EditorStack';
import { act, saved, useForm } from '../kit/form';
import { ItemList } from '../kit/ItemList';
import { LinkList } from '../kit/Links';
import { Option } from '../kit/Option';
import { t } from '../i18n';

function useRemove() {
  const confirm = useConfirm(), s = useStatus();
  return async (l: SavedLogin) => {
    const names = usesOf(s, 'login', l.id).map((p) => p.name).join(', ');
    const ok = await confirm({ title: t('logins.deleteTheLogin', { name: l.name }), body: names ? t('logins.theseVpnsKeepWorkingWith', { names }) : t('logins.noVpnUsesIt'), confirmLabel: t('common.delete'), danger: true });
    return ok && act(async () => { await api('removeLogin', { id: l.id }); await refresh(); }, t('common.deleted'));
  };
}

function LoginEditor({ id, onClose, onSaved }: EditorProps) {
  const s = useStatus(), old = s.logins.find((l) => l.id === id), remove = useRemove();
  const f = useForm({ name: old?.name ?? '', user: old?.user ?? '', pass: '', vpns: id ? usesOf(s, 'login', id).map((p) => p.id) : [] as string[] }, {
    name: (d) => (d.name.trim() ? '' : t('logins.giveTheLoginAName')),
    user: (d) => (d.user.trim() ? '' : t('common.enterTheUsernameFromYour')),
    pass: (d) => (d.pass || old ? '' : t('common.enterThePasswordFromYour')),
  });
  const can = s.profiles.filter((p) => p.needsAuth), other = (login: string) => s.logins.find((l) => l.id === login && l.id !== id)?.name;
  /** A new VPN with a WireGuard file has no login to share. */
  const known = (x: string) => can.some((p) => p.id === x);
  const save = async () => {
    let made = '';
    const ok = await f.save(async (d) => {
      const r = await api<{ id?: string; reconnecting: boolean }>(old ? 'editLogin' : 'addLogin', { ...d, vpns: d.vpns.filter(known), ...(old ? { id } : {}) });
      made = r.id ?? ''; await refresh(); saved(r.reconnecting ? t('common.savedTheVpnIsReconnecting') : t('common.saved'));
    });
    if (ok) { if (made) onSaved?.(made); onClose(); }
  };
  if (id && !old) return <EditorWindow title={t('logins.loginNotFound')}><Text size="sm">{t('logins.thisLoginHasBeenDeleted')}</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : t('common.newSavedLogin'))} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove(old)) onClose(); }}>{t('common.delete')}</Button>}>
      <Stack gap="sm" maw={716}>
        <TextInput label={t('common.name')} placeholder={t('logins.yourVpnProvider')} maxLength={60} data-autofocus {...f.text('name')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="user"><TextInput label={t('common.vpnUsername')} autoComplete="off" {...f.text('user')} /></Option>
          <Option id="pass"><PasswordInput label={t('common.vpnPassword')} autoComplete="new-password" description={old ? t('common.leaveBlankToKeepThe') : undefined} {...f.text('pass')} /></Option>
        </SimpleGrid>
        <Option id="usedBy"><Fieldset legend={t('links.usedBy')}>
          <Text size="xs" c="dimmed" mb="xs">{t('logins.thisReplacesTheLoginThese')}</Text>
          <LinkList kind="vpn" value={f.d.vpns.filter(known)} onChange={(vpns) => f.set({ vpns })} options={can.map((p) => ({ value: p.id, label: p.name, hint: other(p.login) && t('logins.nowUses', { login: other(p.login) }) }))} />
          {f.errors.vpns && <Text size="xs" c="red">{f.errors.vpns}</Text>}
        </Fieldset></Option>
      </Stack>
    </EditorWindow>
  );
}
registerEditor('login', LoginEditor);

export function Logins() {
  const s = useStatus(), remove = useRemove();
  return (
    <ItemList kind="login" text={t('logins.aProvidersUsernameAndPassword')} rows={s.logins} empty={t('logins.noSavedLoginsYetEach')} uses={(l) => usesOf(s, 'login', l.id)} onRemove={(l) => void remove(l)}
      columns={[{ key: 'name', title: t('common.name'), card: 'title', value: (l) => l.name }, { key: 'user', title: t('common.username'), card: 'line', value: (l) => l.user }]} />
  );
}
