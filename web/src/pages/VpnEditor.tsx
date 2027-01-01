import { Button, Fieldset, Group, PasswordInput, SimpleGrid, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import { api, refresh, useStatus } from '../app/api';
import { Info, info } from '../help/help';
import { EditorWindow, registerEditor, useEditor, type EditorProps } from '../kit/EditorStack';
import { act, failed, saved, useForm } from '../kit/form';
import { LinkList } from '../kit/Links';
import { Option } from '../kit/Option';
import { t } from '../i18n';
import { groupChoices } from './Groups';
import { limitError, LimitFields, toDraft, toLimit } from './Limits';
import { VpnFiles } from './VpnFiles';
import { DropFiles, failedNote, KIND, LoginPick, MAX_FILE, nameFrom, providerChoices, tooLarge, useRemoveVpns } from './VpnParts';

const wantsLogin = (text: string) => /^\s*auth-user-pass/m.test(text);

/** One VPN, or several new ones as soon as more than one file is chosen. */
function VpnWindow(p: EditorProps) {
  const [files, setFiles] = useState<File[] | null>(null);
  return files ? <VpnFiles first={files} onClose={p.onClose} /> : <VpnEditor {...p} onMany={setFiles} />;
}

function VpnEditor({ id, onClose, onSaved, onMany }: EditorProps & { onMany: (files: File[]) => void }) {
  const s = useStatus(), old = s.profiles.find((p) => p.id === id), remove = useRemoveVpns(), editor = useEditor();
  const [file, setFile] = useState('');
  const f = useForm({ name: old?.name ?? '', text: '', login: old?.login ?? '', user: old?.user ?? '', pass: '', limit: toDraft(old?.limit), providers: old?.providers ?? [], enabled: old?.enabled ?? true, groups: old ? s.groups.filter((g) => g.vpns.includes(old.id)).map((g) => g.id) : [] as string[] }, {
    limit: (d) => limitError(d.limit),
    name: (d) => (d.name.trim() || !old ? '' : t('vpns.giveTheVpnAName')),
    text: (d) => (d.text.trim() || old ? '' : t('vpns.chooseAVpnFileOr')),
    user: (d) => (needs(d.text) && !d.login && !d.user ? t('common.enterTheUsernameFromYour') : ''),
    pass: (d) => (needs(d.text) && !d.login && !d.pass && !old?.needsAuth ? t('common.enterThePasswordFromYour') : ''),
  });
  const needs = (text: string) => (text ? wantsLogin(text) : !!old?.needsAuth);
  const take = async (files: File[]) => {
    if (files.length > 1) return old ? failed(t('vpns.chooseOneFileItReplaces')) : onMany(files);
    const x = files[0]; if (x.size > MAX_FILE) return failed(tooLarge());
    const text = await x.text().catch(() => null); if (text === null) return failed(t('vpns.thatCantBeReadChoose'));
    setFile(x.name); f.set({ text, ...(f.d.name ? {} : { name: nameFrom(x.name) }) });
  };
  const save = async () => {
    let made = '';
    const ok = await f.save(async (d) => {
      const r = await api<{ id?: string; warnings: string[]; reconnecting?: boolean }>(old ? 'editProfile' : 'addProfile', { ...d, limit: toLimit(d.limit), ...(old ? { id } : {}) });
      made = r.id ?? ''; await refresh();
      saved(r.reconnecting ? t('common.savedTheVpnIsReconnecting') : t('common.saved'));
      const odd = r.warnings.filter((w) => d.text && w);
      if (odd.length) failedNote(odd);
    });
    if (ok) { if (made) onSaved?.(made); onClose(); }
  };
  const share = () => act(async () => { const r = await api<{ id: string }>('addLogin', { copy: id }); await refresh(); editor.open('login', r.id); }, t('vpns.loginSavedChooseTheOther'));
  if (id && !old) return <EditorWindow title={t('vpns.vpnNotFound')}><Text size="sm">{t('vpns.thisVpnHasBeenDeleted')}</Text></EditorWindow>;
  return (
    <EditorWindow title={f.d.name || (old ? old.name : t('vpns.newVpn'))} dirty={f.dirty} saving={f.saving} onSave={() => void save()}
      footer={old && <Button variant="light" color="red" onClick={async () => { if (await remove([old])) onClose(); }}>{t('common.delete')}</Button>}>
      <Stack gap="sm" maw={716}>
        {old && <Text size="sm" c="dimmed">{t('vpns.toPortTheSavedFile', { x: KIND[old.type], server: old.server, port: old.port, x2: old.proto.toUpperCase() })}</Text>}
        <Option id="name"><TextInput label={t('common.name')} description={old ? undefined : t('vpns.leftBlankTheServersName')} maxLength={60} data-autofocus {...f.text('name')} /></Option>
        <Option id="enabled"><Group gap={4} wrap="nowrap"><Switch label={t('vpns.switchedOn')} checked={f.d.enabled} onChange={(e) => f.set({ enabled: e.currentTarget.checked })} /><Info text={t('about.vpnOn')} /></Group></Option>
        <Option id="file"><DropFiles many={!old} onFiles={(x) => void take(x)}>{file ? t('vpns.chosen', { file }) : old ? t('vpns.dropANewFileHere') : t('vpns.dropWireguardConfOrOpenvpn')}</DropFiles></Option>
        <Textarea {...info(old ? t('vpns.newFileContents') : t('vpns.fileContents'), t('about.vpnFile'))} description={old ? t('vpns.leaveBlankToKeepThe') : t('vpns.filledInFromTheFile')} autosize minRows={4} maxRows={12} spellCheck={false} styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }} {...f.text('text')} />
        {needs(f.d.text) && <Option id="login"><LoginPick own value={f.d.login} error={f.errors.login} onChange={(login) => f.set({ login })} /></Option>}
        {needs(f.d.text) && !f.d.login && (
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput label={t('common.vpnUsername')} autoComplete="off" {...f.text('user')} />
            <PasswordInput label={t('common.vpnPassword')} autoComplete="new-password" description={old?.needsAuth ? t('common.leaveBlankToKeepThe') : undefined} {...f.text('pass')} />
          </SimpleGrid>
        )}
        <Option id="vpnGroups"><Fieldset legend={<Group gap={4}>{t('kind.group.many')}<Info text={t('about.vpnGroups')} /></Group>}>
          <LinkList kind="group" value={f.d.groups} onChange={(groups) => f.set({ groups })} options={groupChoices(s)} empty={t('groups.inNoGroup')} />
          {f.errors.groups && <Text size="xs" c="red">{f.errors.groups}</Text>}
        </Fieldset></Option>
        <LimitFields kind="vpn" id={id} name={old?.name ?? ''} limit={old?.limit} quota={old?.quota} draft={f.d.limit} set={(limit) => f.set({ limit })} error={f.errors.limit} />
        <Option id="providers"><Fieldset legend={<Group gap={4}>{t('kind.provider.many')}<Info text={t('about.vpnProviders')} /></Group>}>
          <LinkList kind="provider" ordered value={f.d.providers} onChange={(providers) => f.set({ providers })} options={providerChoices(s)} empty={t('vpns.testedWithTheMain')} />
          {f.errors.providers && <Text size="xs" c="red">{f.errors.providers}</Text>}
        </Fieldset></Option>
        {old?.needsAuth && !old.login && !f.dirty && <Group gap="xs"><Button variant="light" size="compact-sm" onClick={() => void share()}>{t('vpns.shareThisLogin')}</Button><Text size="xs" c="dimmed">{t('vpns.savesItSoThatYour')}</Text></Group>}
      </Stack>
    </EditorWindow>
  );
}
registerEditor('vpn', VpnWindow);
