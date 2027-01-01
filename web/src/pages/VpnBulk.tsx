import { Fieldset, Select, Stack, Text } from '@mantine/core';
import { api, refresh, useStatus } from '../app/api';
import { EditorWindow, registerEditor, type EditorProps } from '../kit/EditorStack';
import { saved, useForm } from '../kit/form';
import { LinkList, type Choice } from '../kit/Links';
import { t } from '../i18n';
import { groupChoices } from './Groups';
import { providerChoices } from './VpnParts';

/** What happens to one kind of link of all the chosen VPNs. */
interface Change { how: 'keep' | 'add' | 'remove' | 'set'; ids: string[] }
const KEEP: Change = { how: 'keep', ids: [] };
const HOW = () => [{ value: 'keep', label: t('bulk.keep') }, { value: 'add', label: t('bulk.add') }, { value: 'remove', label: t('bulk.remove') }, { value: 'set', label: t('bulk.replace') }];
const wrong = (c: Change) => (['add', 'remove'].includes(c.how) && !c.ids.length ? t('bulk.linkAtLeastOne') : '');

function Part({ title, kind, options, ordered, none, value, error, onChange }: { title: string; kind: string; options: Choice[]; /** The order of the links counts. */ ordered?: boolean; /** What it means to replace them with nothing. */ none: string; value: Change; error?: string; onChange: (c: Change) => void }) {
  return (
    <Fieldset legend={title}>
      <Select aria-label={title} allowDeselect={false} w={{ base: '100%', xs: 220 }} mb={value.how === 'keep' ? 0 : 'sm'} data={HOW()} value={value.how} onChange={(how) => onChange({ ...value, how: how as Change['how'] })} />
      {value.how !== 'keep' && <LinkList kind={kind} ordered={ordered && value.how !== 'remove'} options={options} value={value.ids} onChange={(ids) => onChange({ ...value, ids })} empty={value.how === 'set' ? none : undefined} />}
      {error && <Text size="xs" c="red">{error}</Text>}
    </Fieldset>
  );
}

/** The same change to several VPNs. The id holds theirs, with commas between. */
function VpnBulk({ id, onClose }: EditorProps) {
  const s = useStatus(), list = s.profiles.filter((p) => id?.split(',').includes(p.id)), n = list.length;
  const f = useForm({ groups: KEEP, providers: KEEP }, { groups: (d) => wrong(d.groups), providers: (d) => wrong(d.providers) });
  const save = async () => {
    const ok = await f.save(async (d) => {
      await api('editProfiles', { ids: list.map((p) => p.id), ...Object.fromEntries(Object.entries(d).filter(([, c]) => c.how !== 'keep')) });
      await refresh(); saved(t('bulk.vpnsChanged', { count: n }));
    });
    if (ok) onClose();
  };
  return (
    <EditorWindow title={t('bulk.editVpns', { count: n })} dirty={n > 0 && Object.values(f.d).some((c) => c.how !== 'keep')} saving={f.saving} onSave={() => void save()}>
      <Stack gap="sm" maw={716}>
        <Text size="sm" c="dimmed">{[list.slice(0, 10).map((p) => p.name).join(', '), n > 10 ? t('statistics.andMore', { n: n - 10 }) : ''].filter(Boolean).join(' ')}</Text>
        <Part title={t('kind.group.many')} kind="group" options={groupChoices(s)} none={t('groups.inNoGroup')} value={f.d.groups} error={f.errors.groups} onChange={(groups) => f.set({ groups })} />
        <Part title={t('kind.provider.many')} kind="provider" ordered options={providerChoices(s)} none={t('vpns.testedWithTheMain')} value={f.d.providers} error={f.errors.providers} onChange={(providers) => f.set({ providers })} />
      </Stack>
    </EditorWindow>
  );
}
registerEditor('vpnbulk', VpnBulk);
