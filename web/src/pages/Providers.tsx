import { Alert, Anchor, Badge, Button, Checkbox, Group, NumberInput, SegmentedControl, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Trans } from 'react-i18next';
import { api, refresh, useStatus, type Source } from '../app/api';
import { useConfirm } from '../kit/Confirm';
import { EditorWindow, registerEditor, type EditorProps } from '../kit/EditorStack';
import { usesOf } from '../app/items';
import { act, saved, useForm } from '../kit/form';
import { saveSettings } from './Settings';
import { byteUnit } from '../app/format';
import { info } from '../help/help';
import { CopyBlock, Two } from '../kit/parts';
import { t } from '../i18n';
import { Option } from '../kit/Option';
import { ItemList } from '../kit/ItemList';

type Num = number | string;
const KIND = () => ({ download: t('providers.download'), fast: t('providers.download'), iperf3: 'iperf3', ookla: 'Ookla' });
const whole = (v: Num, lo: number, hi: number, message: string) => (v !== '' && Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? '' : message);
/** What a test with it does. */
export const loads = (x: Source, vpn?: string) => { const through = vpn ? `"${vpn}"` : t('providers.eachVpn'); return x.kind === 'ookla' ? t('providers.ooklaLoads', { through }) : x.kind === 'iperf3' ? t('providers.downloadsForSecondsFromAn', { secs: x.secs, through }) : t('providers.downloadsUpToMbThrough', { size: x.size, through }); };
const place = (x: Source) => (x.kind === 'ookla' ? t('providers.ooklaNearest') : x.kind === 'iperf3' ? (x.portTo !== x.port ? t('providers.portsTo', { host: x.host, port: x.port, portTo: x.portTo }) : t('providers.port', { host: x.host, port: x.port })) : x.url ?? '');

/** Ookla's tool isn't part of the gateway: this says how to add it, and asks for its terms before the gateway may start it. */
function OoklaEditor({ onClose, name }: { onClose: () => void; name: string }) {
  const s = useStatus(), f = useForm({ ookla: s.settings.speed.ookla }, {});
  const q = useQuery({ queryKey: ['ookla'], queryFn: () => api<{ version: string; docker: boolean; apt: boolean }>('ooklaInfo'), staleTime: 0 }), i = q.data;
  const link = (href: string) => <Anchor inherit href={href} target="_blank" rel="noreferrer" />;
  const save = async () => { if (await f.save(async (d) => { await saveSettings((now) => ({ speed: { ...now.speed, ookla: d.ookla } })); })) onClose(); };
  return (
    <EditorWindow title={name} dirty={f.dirty} saving={f.saving} onSave={() => void save()}>
      <Stack gap="md">
        <Text size="sm">{t('providers.ooklaAbout')}</Text>
        <Option id="kind"><Stack gap="xs">
          <Group gap="xs"><Text size="sm" fw={500}>{t('providers.ooklaTool')}</Text>{i && <Badge variant="light" tt="none" color={i.version ? 'green' : 'yellow'}>{i.version ? t('providers.installed') : t('providers.notInstalled')}</Badge>}</Group>
          {i?.version && <Text size="sm" c="dimmed">{i.version}</Text>}
          {i && !i.version && <>
            {i.docker ? <><Text size="sm"><Trans i18nKey="providers.ooklaDocker" components={{ a: link('https://www.speedtest.net/apps/cli') }} /></Text><CopyBlock value="- ./speedtest:/usr/local/bin/speedtest:ro" /></>
              : i.apt ? <><Text size="sm">{t('providers.ooklaApt')}</Text><CopyBlock value={'curl -s https://packagecloud.io/install/repositories/ookla/speedtest-cli/script.deb.sh | bash\napt-get install speedtest'} /><Text size="sm" c="dimmed"><Trans i18nKey="providers.ooklaNoPackage" components={{ a: link('https://www.speedtest.net/apps/cli') }} /></Text></>
                : <Text size="sm"><Trans i18nKey="providers.ooklaOther" components={{ a: link('https://www.speedtest.net/apps/cli') }} /></Text>}
            <Button variant="light" size="xs" style={{ alignSelf: 'flex-start' }} loading={q.isFetching} onClick={() => void q.refetch()}>{t('providers.lookAgain')}</Button>
          </>}
        </Stack></Option>
        <Option id="details"><Text size="sm">{t('providers.ooklaData')}</Text></Option>
        <Alert color="yellow" title={t('providers.ooklaLicense')}>{t('providers.ooklaLimits')}</Alert>
        <Checkbox label={t('providers.ooklaAccept')} description={<Trans i18nKey="providers.ooklaLinks" components={{ a: link('https://www.speedtest.net/about/eula'), b: link('https://www.speedtest.net/about/terms'), c: link('https://www.speedtest.net/about/privacy') }} />} checked={f.d.ookla} onChange={(e) => f.set({ ookla: e.currentTarget.checked })} />
      </Stack>
    </EditorWindow>
  );
}

function ProviderEditor(p: EditorProps) {
  const x = useStatus().speed.sources.find((y) => y.id === p.id);
  return x?.kind === 'ookla' ? <OoklaEditor name={x.name} onClose={p.onClose} /> : <OwnEditor {...p} />;
}

function OwnEditor({ id, onClose, onSaved }: EditorProps) {
  const old = useStatus().speed.sources.find((x) => x.id === id);
  const f = useForm<{ name: string; kind: Source['kind']; url: string; size: Num; host: string; port: Num; portTo: Num; secs: Num }>({
    name: old?.name ?? '', kind: old?.kind ?? 'download', url: old?.url ?? '', size: old?.size ?? 50, host: old?.host ?? '', port: old?.port ?? 5201, portTo: old?.portTo && old.portTo !== old.port ? old.portTo : '', secs: old?.secs ?? 5,
  }, {
    name: (d) => (d.name.trim() ? '' : t('providers.giveTheProviderAName')),
    url: (d) => (d.kind !== 'download' || /^https?:\/\/\S+$/i.test(d.url.trim()) ? '' : t('providers.enterAFullAddressThat')),
    size: (d) => (d.kind === 'download' ? whole(d.size, 5, 1000, t('providers.enterFrom5To1000')) : ''),
    host: (d) => (d.kind !== 'iperf3' || d.host.trim() ? '' : t('providers.enterTheServersHostnameOr')),
    port: (d) => (d.kind === 'iperf3' ? whole(d.port, 1, 65535, t('providers.enterAPortFrom1')) : ''),
    portTo: (d) => (d.kind !== 'iperf3' || d.portTo === '' ? '' : whole(d.portTo, Number(d.port) || 1, 65535, t('providers.enterAPortThatIs'))),
    secs: (d) => (d.kind === 'iperf3' ? whole(d.secs, 1, 30, t('providers.enterFrom1To30')) : ''),
  });
  const num = (k: 'size' | 'port' | 'portTo' | 'secs') => ({ allowDecimal: false, value: f.d[k], error: f.errors[k], onBlur: f.text(k).onBlur, onChange: (v: Num) => f.set({ [k]: v }) });
  const save = async () => {
    let made = '';
    if (await f.save(async (d) => { made = (await api<{ id: string }>('saveSource', { ...(old ? { id: old.id } : {}), ...d })).id; await refresh(); })) { saved(); if (!old) onSaved?.(made); onClose(); }
  };
  return (
    <EditorWindow title={old ? old.name : t('providers.newProvider')} dirty={f.dirty} saving={f.saving} onSave={() => void save()}>
      <Stack gap="sm">
        <TextInput label={t('common.name')} maxLength={60} data-autofocus {...f.text('name')} />
        <div><Text size="sm" fw={500} mb={4}>{t('common.type')}</Text><Option id="kind"><SegmentedControl aria-label={t('common.type')} data={[{ value: 'download', label: t('providers.downloadAFile') }, { value: 'iperf3', label: t('providers.iperf3Server') }]} value={f.d.kind} onChange={(v) => f.set({ kind: v as Source['kind'] })} /></Option></div>
        <Option id="details">{f.d.kind === 'download' ? <Stack gap="sm">
          <TextInput {...info(t('providers.fileAddress'), t('about.sourceUrl'))} placeholder="https://speed.example.com/100MB.bin" {...f.text('url')} />
          <SimpleGrid cols={{ base: 1, sm: 2 }}><NumberInput {...info(t('providers.downloadUpTo'), t('about.sourceSize'))} suffix={` ${byteUnit('MB')}`} min={5} max={1000} {...num('size')} /></SimpleGrid>
        </Stack> : <Stack gap="sm">
          <TextInput {...info(t('common.server'), t('about.sourceHost'))} placeholder="iperf.example.com" {...f.text('host')} />
          <SimpleGrid cols={{ base: 1, sm: 3 }}>
            <NumberInput {...info(t('common.port'), t('about.sourcePort'))} min={1} max={65535} {...num('port')} />
            <NumberInput {...info(t('providers.lastPort'), t('about.sourcePortTo'))} placeholder={t('common.same')} min={1} max={65535} {...num('portTo')} />
            <NumberInput {...info(t('providers.testEachVpnFor'), t('about.sourceSecs'))} suffix={t('providers.seconds')} min={1} max={30} {...num('secs')} />
          </SimpleGrid>
        </Stack>}</Option>
      </Stack>
    </EditorWindow>
  );
}
registerEditor('provider', ProviderEditor);

export function Providers() {
  const s = useStatus(), main = s.settings.speed.source, confirm = useConfirm();
  const remove = async (x: Source) => {
    const names = usesOf(s, 'provider', x.id).map((p) => p.name).join(', ');
    if (!(await confirm({ title: t('providers.deleteTheProvider', { name: x.name }), body: [x.id === main ? t('providers.itIsTheMainOne') : t('providers.itsEarlierResultsStayIn'), names && t('providers.theseVpnsLoseTheLink', { names })].filter(Boolean).join(' '), confirmLabel: t('common.delete'), danger: true }))) return;
    await act(async () => { await api('removeSource', { id: x.id }); await refresh(); }, t('common.deleted'));
  };
  return (
    <ItemList kind="provider" text={t('providers.theMainProviderIsUsed')} rows={s.speed.sources} uses={(x) => usesOf(s, 'provider', x.id)} builtIn={(x) => x.builtIn} onRemove={(x) => void remove(x)}
      actions={[{ label: t('providers.makeMain'), onClick: (x) => void act(async () => { await api('mainSource', { id: x.id }); await refresh(); }, t('providers.isTheMainProviderNow', { name: x.name })), hidden: (x) => x.id === main || (x.kind === 'ookla' && !s.settings.speed.ookla) }]}
      canOpen={(x) => !x.builtIn || x.kind === 'ookla'}
        columns={[
          { key: 'name', title: t('common.name'), card: 'title', value: (x) => x.name, render: (x) => <Group gap="xs" wrap="nowrap">{x.name}{x.id === main && <Badge variant="light" tt="none">{t('providers.main')}</Badge>}</Group> },
          { key: 'kind', title: t('common.type'), card: 'badge', filter: 'select', value: (x) => KIND()[x.kind] },
          { key: 'place', title: t('common.address'), card: 'line', filter: 'text', value: place, render: (x) => <Two sub={x.kind === 'ookla' && !s.settings.speed.ookla ? t('providers.ooklaOpenIt') : x.builtIn ? t('providers.builtIn') : undefined}><span style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{place(x)}</span></Two> },
          { key: 'each', title: t('providers.forEachVpn'), card: 'line', value: (x) => (x.kind === 'ookla' ? t('providers.ooklaEach') : x.kind === 'iperf3' ? t('providers.seconds2', { secs: x.secs }) : t('providers.upToMb', { size: x.size })) },
        ]} />
  );
}
