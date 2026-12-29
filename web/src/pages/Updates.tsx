import { Accordion, Alert, Badge, Button, Card, Code, Group, Loader, NumberInput, Select, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, expectNewPage, useStatus, type Updates as Info } from '../app/api';
import { ago, time as at } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { act, useForm, useUnsaved } from '../kit/form';
import { info } from '../help/help';
import { Line } from '../kit/parts';
import { SaveBar, saveSettings } from './Settings';
import { AtTime } from './Switching';
import { t } from '../i18n';
import { say } from '../app/gateway';
import { Option } from '../kit/Option';

const DOCKER = 'docker compose pull\ndocker compose up -d';
export function Updates() {
  const queries = useQueryClient(), confirm = useConfirm(), s = useStatus(), asked = useRef(false);
  const { data: u, error } = useQuery({ queryKey: ['updates'], queryFn: () => api<Info>('updates'), refetchInterval: (q) => (q.state.data?.running ? 1500 : false), retry: true });
  const send = (name: string, body = {}) => act(async () => { queries.setQueryData(['updates'], await api<Info>(name, body)); });
  const up = s.state === 'connected';
  // Looking takes a moment, so an old answer is refreshed on opening the page.
  useEffect(() => { if (u && up && !asked.current && !u.running && Date.now() - u.at > 3600_000) { asked.current = true; void send('updateCheck'); } });
  if (!u) return error ? <Alert color="red">{error.message}</Alert> : <Loader size="sm" />;
  const f = u.found, dev = u.version === 'dev', installing = u.running && u.step === 'install';
  const install = async () => {
    if (!f || !(await confirm({ title: t('updates.installVersion', { version: f.version }), body: t('updates.clientsAreCutOffFor'), confirmLabel: t('updates.install') }))) return;
    if (await send('updateInstall')) expectNewPage();
  };
  return (
    <Stack>
      {u.error && <Alert color="red" title={u.step === 'install' ? t('updates.theUpdateWasNotInstalled') : t('updates.couldNotLookForUpdates')} style={{ overflowWrap: 'anywhere' }}>{say(u.error)}</Alert>}
      {u.installed && !u.running && <Alert color="green" title={t('updates.versionIsInstalled', { version: u.version })}>{t('updates.lookAtStatusAndRun')}</Alert>}
      <Card withBorder>
        <Stack gap="sm" maw={560}>
          <Line label={t('updates.installed')}>{dev ? t('updates.developmentVersion') : u.version}</Line>
          {u.branch !== 'main' && <Line label={t('updates.follows')}>{t('updates.branch', { branch: u.branch })}</Line>}
          <Line label={t('updates.newest')}>{f ? <Group gap="xs" justify="flex-end">{f.version}{f.prerelease && <Badge variant="light" tt="none" color="yellow">{t('updates.preRelease')}</Badge>}{!f.newer && <Badge variant="light" tt="none" color="green">{t('updates.upToDate')}</Badge>}</Group> : t('common.notKnownYet')}</Line>
          <Line label={t('updates.lastChecked')}>{ago(u.at)}</Line>
          {!!u.next && <Line label={t('updates.nextCheck')}>{u.next < Date.now() ? t('updates.soon') : at(u.next)}</Line>}
          {u.waiting && <Text size="sm">{t('updates.versionIsInstalledAutomaticallyAt', { waiting: u.waiting, clock: u.clock })}</Text>}
          {u.failed && u.failed !== u.version && <Text size="sm" c="orange">{t('updates.versionWasTriedAndDidnt', { failed: u.failed })}</Text>}
          {!up && <Text size="sm" c="dimmed">{t('updates.updatesAreDownloadedThroughThe')}</Text>}
        </Stack>
        <Group justify="flex-end" mt="md">
          <Button variant={f?.newer ? 'default' : 'light'} disabled={!up || installing} loading={u.running && !installing} onClick={() => void send('updateCheck')}>{t('common.checkNow')}</Button>
          {(f?.newer || installing) && !u.docker && <Button disabled={!up && !installing} loading={installing} onClick={() => void install()}>{t('updates.install')}</Button>}
        </Group>
      </Card>
      <Automatic u={u} onSaved={() => void send('updateCheck')} />
      {installing && <Card withBorder><Title order={5} mb="xs">{t('updates.installing')}</Title><Text size="sm" c="dimmed" mb="xs">{t('updates.thisPageStopsAnsweringFor')}</Text>{!!u.lines.length && <Code block>{u.lines.map(say).join('\n')}</Code>}</Card>}
      {f?.newer && u.docker && <Card withBorder><Title order={5} mb="xs">{t('updates.installItOnTheDocker')}</Title><Text size="sm" c="dimmed" mb="xs">{t('updates.inTheFolderWithCompose')}</Text><Code block>{DOCKER}</Code></Card>}
      {f?.newer && f.notes && <Card withBorder><Title order={5} mb="xs">{t('updates.whatsNew')}</Title><Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{f.notes}</Text></Card>}
      {!!u.recent.length && (
        <Card withBorder>
          <Title order={5} mb="xs">{t('updates.recentReleases')}</Title>
          <Accordion variant="separated">
            {u.recent.map((r) => (
              <Accordion.Item key={r.version} value={r.version}>
                <Accordion.Control><Group gap="xs">{r.version}{r.prerelease && <Badge variant="light" tt="none" color="yellow">{t('updates.preRelease')}</Badge>}{r.version === u.version && <Badge variant="light" tt="none" color="green">{t('updates.installed')}</Badge>}</Group></Accordion.Control>
                <Accordion.Panel><Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.notes || t('updates.noNotes')}</Text></Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        </Card>
      )}
    </Stack>
  );
}

function Automatic({ u, onSaved }: { u: Info; onSaved: () => void }) {
  const s = useStatus().settings.updates, main = u.branch === 'main', hands = main && !u.docker;
  const f = useForm({ mode: s.mode as string, pre: s.pre, every: s.every as number | string, at: s.at }, { every: (d) => (Number.isInteger(Number(d.every)) && d.every !== '' && Number(d.every) >= 1 && Number(d.every) <= 720 ? '' : t('updates.hoursBetweenChecksMustBe')) });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Title order={5} mb="xs">{t('updates.whenANewVersionIs')}</Title>
      <Stack gap="sm" maw={716}>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Option id="updateMode"><Select {...info(t('updates.whatToDo'), t('about.updateMode'))} allowDeselect={false} value={f.d.mode} onChange={(v) => f.set({ mode: v ?? 'notify' })}
            data={[{ value: 'off', label: t('updates.nothingILookMyself') }, { value: 'notify', label: t('updates.checkAndTellMe') }, { value: 'auto', label: hands ? t('updates.checkAndInstallIt') : t('updates.checkAndInstallItNot'), disabled: !hands }]} /></Option>
          {f.d.mode !== 'off' && <Option id="updateEvery"><NumberInput label={t('updates.checkEvery')} suffix={t('common.hours')} min={1} max={720} value={f.d.every} error={f.errors.every} onBlur={f.text('every').onBlur} onChange={(v) => f.set({ every: v })} /></Option>}
          {f.d.mode === 'auto' && <AtTime value={f.d.at} error={f.errors.at} onChange={(at) => f.set({ at })} />}
        </SimpleGrid>
        {main && <Option id="preReleases"><Switch label={t('updates.includePreReleases')} description={t('updates.newerButLessTested')} checked={f.d.pre} onChange={(e) => f.set({ pre: e.currentTarget.checked })} /></Option>}
        {!hands && <Text size="sm" c="dimmed">{u.docker ? t('updates.inDockerANewVersion') : t('updates.thisGatewayFollowsTheBranch', { branch: u.branch })}</Text>}
      </Stack>
      <SaveBar f={f} save={async (d) => { await saveSettings(() => ({ updates: { mode: d.mode as 'off' | 'notify' | 'auto', pre: d.pre, every: Number(d.every), at: d.at } })); if (d.pre !== s.pre) onSaved(); }} />
    </Card>
  );
}
