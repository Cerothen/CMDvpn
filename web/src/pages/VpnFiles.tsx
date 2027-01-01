import { Alert, CloseButton, Fieldset, Group, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { api, refresh, useStatus, type Vpn } from '../app/api';
import { say } from '../app/gateway';
import { EditorWindow } from '../kit/EditorStack';
import { ruleOf } from '../app/state';
import { failed, saved } from '../kit/form';
import { LinkList } from '../kit/Links';
import { t } from '../i18n';
import { groupChoices } from './Groups';
import { DropFiles, failedNote, KIND, LoginPick, MAX_FILE, nameFrom } from './VpnParts';

interface Picked { key: number; file: string; name: string; text: string }
interface Look { files: { error?: string; type?: Vpn['type']; server?: string; needsAuth?: boolean; warnings?: string[] }[] }
/** Several new VPNs at once, with one saved login for those that need one. */
export function VpnFiles({ first, onClose }: { first: File[]; onClose: () => void }) {
  const s = useStatus(), next = useRef(0), started = useRef(false), [list, setList] = useState<Picked[]>([]), [look, setLook] = useState<{ of: string; r: Look } | null>(null);
  const [login, setLogin] = useState(s.logins.length === 1 ? s.logins[0].id : ''), [wrong, setWrong] = useState(''), [saving, setSaving] = useState(false), [enabled, setEnabled] = useState(true), [groups, setGroups] = useState<string[]>([]);
  const add = async (files: File[]) => {
    const read = await Promise.all(files.map(async (x) => {
      // A dropped folder can't be read. Neither that nor a file that is too large gets into the list.
      const text = x.size > MAX_FILE ? null : await x.text().catch(() => null);
      return text === null ? x.name : { key: next.current++, file: x.name, name: nameFrom(x.name), text };
    }));
    const lost = read.filter((x) => typeof x === 'string');
    if (lost.length) failed(t('vpns.chooseTheFilesThemselves', { files: [lost.slice(0, 5).join(', '), lost.length > 5 ? t('statistics.andMore', { n: lost.length - 5 }) : ''].filter(Boolean).join(' ') }), t('vpns.someFilesCantBeUsed'));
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
  const needs = good.some((x) => x.is!.needsAuth), unnamed = good.some((x) => !x.name.trim());
  const odd = [...new Set(good.flatMap((x) => x.is!.warnings ?? []))], source = s.speed.sources.find((x) => x.id === s.settings.speed.source);
  const save = async () => {
    if (needs && !login) { setWrong(t('vpns.chooseTheLoginThatThese')); return; }
    if (unnamed) { failed(t('vpns.giveEachVpnAName'), t('common.notSavedYet')); return; }
    setSaving(true);
    try { await api('addProfiles', { files: good.map(({ name, text }) => ({ name, text })), login: needs ? login : '', enabled, groups }); await refresh(); saved(t('vpns.added', { count: good.length })); if (odd.length) failedNote(odd); onClose(); } catch (e) { failed(e, t('common.notSavedYet')); } finally { setSaving(false); }
  };
  return (
    <EditorWindow title={t('vpns.newVpns')} dirty={list.length > 0} saving={saving} onSave={() => { if (!known) return; if (!good.length) failed(t('vpns.noneOfTheseFilesCan')); else void save(); }} saveLabel={good.length ? t('vpns.addN', { count: good.length }) : t('vpns.addVpns')}>
      <Stack gap="sm" maw={716}>
        <DropFiles many onFiles={(x) => void add(x)}>{t('vpns.dropMoreWireguardConfOr')}</DropFiles>
        {needs && <LoginPick value={login} error={wrong} onChange={(x) => { setLogin(x); setWrong(''); }} />}
        {needs && good.some((x) => !x.is!.needsAuth) && <Text size="xs" c="dimmed">{t('vpns.filesMarkedNoLoginNeeded')}</Text>}
        <Switch label={t('vpns.switchedOn')} description={t('about.vpnOn')} checked={enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} />
        <Fieldset legend={t('groups.putAllInGroups')}><LinkList kind="group" value={groups} onChange={setGroups} options={groupChoices(s)} empty={t('groups.inNoGroup')} /></Fieldset>
        {known && bad > 0 && <Alert color="orange" title={t('vpns.wontBeAdded', { count: bad })}>{t('vpns.theReasonIsUnderIts')}</Alert>}
        <Stack gap="xs">
          {[...rows.filter((x) => x.is?.error), ...rows.filter((x) => !x.is?.error)].map((x) => (
            <Group key={x.key} gap="sm" wrap="nowrap" align="flex-start">
              <div style={{ flex: 1, minWidth: 0 }}>
                {x.is?.error ? <Text size="sm" fw={600} truncate>{x.file}</Text> : <TextInput size="xs" aria-label={t('vpns.nameFor', { file: x.file })} maxLength={60} value={x.name} onChange={(e) => { const name = e.currentTarget.value; setList((l) => l.map((y) => (y.key === x.key ? { ...y, name } : y))); }} />}
                <Text size="xs" c={x.is?.error ? 'red' : 'dimmed'} mt={2} style={{ overflowWrap: 'anywhere' }}>{!x.is ? t('vpns.lookingAtTheFile') : x.is.error ? say(x.is.error) : [`${KIND[x.is.type!]}, ${x.is.server}`, x.is.needsAuth ? '' : t('vpns.noLoginNeeded')].filter(Boolean).join('. ')}</Text>
              </div>
              <CloseButton aria-label={t('vpns.leaveOut', { file: x.file })} title={t('vpns.leaveThisOneOut')} onClick={() => setList((l) => l.filter((y) => y.key !== x.key))} />
            </Group>
          ))}
        </Stack>
        {ruleOf(s).order === 'best' && enabled && good.length > 0 && <Text size="xs" c="dimmed">{[source?.size ? t('vpns.theGatewayThenTestsThe', { size: source.size }) : t('vpns.theGatewayThenTestsThe2'), t('vpns.newOnesAreInUse')].join(' ')}</Text>}
      </Stack>
    </EditorWindow>
  );
}
