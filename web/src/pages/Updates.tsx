import { Accordion, Alert, Badge, Button, Card, Code, Group, Loader, NumberInput, Select, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, expectNewPage, useStatus, type Updates as Info } from '../app/api';
import { ago, time as at } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { act, useForm, useUnsaved } from '../kit/form';
import { info, Line } from '../kit/parts';
import { about } from '../text';
import { SaveBar, saveSettings } from './Settings';
import { AtTime } from './Switching';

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
    if (!f || !(await confirm({ title: `Install version ${f.version}?`, body: 'Clients are cut off for a minute or so, and you have to sign in again. If the new version doesn\'t start, this one comes back by itself. Your settings are kept.', confirmLabel: 'Install' }))) return;
    if (await send('updateInstall')) expectNewPage();
  };
  return (
    <Stack>
      {u.error && <Alert color="red" title={u.step === 'install' ? 'The update was not installed' : 'Could not look for updates'} style={{ overflowWrap: 'anywhere' }}>{u.error}</Alert>}
      {u.installed && !u.running && <Alert color="green" title={`Version ${u.version} is installed`}>Look at Status and run a leak test to be sure that all is well.</Alert>}
      <Card withBorder>
        <Stack gap="sm" maw={560}>
          <Line label="Installed">{dev ? 'Development version' : u.version}</Line>
          {u.branch !== 'main' && <Line label="Follows">Branch {u.branch}</Line>}
          <Line label="Newest">{f ? <Group gap="xs" justify="flex-end">{f.version}{f.prerelease && <Badge variant="light" tt="none" color="yellow">Pre-release</Badge>}{!f.newer && <Badge variant="light" tt="none" color="green">Up to date</Badge>}</Group> : 'Not known yet'}</Line>
          <Line label="Last checked">{ago(u.at)}</Line>
          {!!u.next && <Line label="Next check">{u.next < Date.now() ? 'Soon' : at(u.next)}</Line>}
          {u.waiting && <Text size="sm">Version {u.waiting} is installed automatically at about {u.clock}.</Text>}
          {u.failed && u.failed !== u.version && <Text size="sm" c="orange">Version {u.failed} was tried and didn't work. It is not installed automatically again.</Text>}
          {!up && <Text size="sm" c="dimmed">Updates are downloaded through the VPN, so connect one first.</Text>}
        </Stack>
        <Group justify="flex-end" mt="md">
          <Button variant={f?.newer ? 'default' : 'light'} disabled={!up || installing} loading={u.running && !installing} onClick={() => void send('updateCheck')}>Check now</Button>
          {(f?.newer || installing) && !u.docker && <Button disabled={!up && !installing} loading={installing} onClick={() => void install()}>Install</Button>}
        </Group>
      </Card>
      <Automatic u={u} onSaved={() => void send('updateCheck')} />
      {installing && <Card withBorder><Title order={5} mb="xs">Installing</Title><Text size="sm" c="dimmed" mb="xs">This page stops answering for a moment, then asks you to sign in again.</Text>{!!u.lines.length && <Code block>{u.lines.join('\n')}</Code>}</Card>}
      {f?.newer && u.docker && <Card withBorder><Title order={5} mb="xs">Install it on the Docker host</Title><Text size="sm" c="dimmed" mb="xs">In the folder with compose.yaml. Clients are cut off for a moment. Your settings are kept.</Text><Code block>docker compose pull{'\n'}docker compose up -d</Code></Card>}
      {f?.newer && f.notes && <Card withBorder><Title order={5} mb="xs">What's new</Title><Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{f.notes}</Text></Card>}
      {!!u.recent.length && (
        <Card withBorder>
          <Title order={5} mb="xs">Recent releases</Title>
          <Accordion variant="separated">
            {u.recent.map((r) => (
              <Accordion.Item key={r.version} value={r.version}>
                <Accordion.Control><Group gap="xs">{r.version}{r.prerelease && <Badge variant="light" tt="none" color="yellow">Pre-release</Badge>}{r.version === u.version && <Badge variant="light" tt="none" color="green">Installed</Badge>}</Group></Accordion.Control>
                <Accordion.Panel><Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.notes || 'No notes.'}</Text></Accordion.Panel>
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
  const f = useForm({ mode: s.mode as string, pre: s.pre, every: s.every as number | string, at: s.at }, { every: (d) => (Number.isInteger(Number(d.every)) && d.every !== '' && Number(d.every) >= 1 && Number(d.every) <= 720 ? '' : 'Hours between checks must be a whole number from 1 to 720') });
  useUnsaved(f.dirty);
  return (
    <Card withBorder>
      <Title order={5} mb="xs">When a new version is out</Title>
      <Stack gap="sm" maw={716}>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select {...info('What to do', about.updateMode)} allowDeselect={false} value={f.d.mode} onChange={(v) => f.set({ mode: v ?? 'notify' })}
            data={[{ value: 'off', label: 'Nothing. I look myself' }, { value: 'notify', label: 'Check, and tell me' }, { value: 'auto', label: hands ? 'Check, and install it' : 'Check, and install it (not possible here)', disabled: !hands }]} />
          {f.d.mode !== 'off' && <NumberInput label="Check every" suffix=" hours" min={1} max={720} value={f.d.every} error={f.errors.every} onBlur={f.text('every').onBlur} onChange={(v) => f.set({ every: v })} />}
          {f.d.mode === 'auto' && <AtTime value={f.d.at} error={f.errors.at} onChange={(at) => f.set({ at })} />}
        </SimpleGrid>
        {main && <Switch label="Include pre-releases" description="Newer, but less tested." checked={f.d.pre} onChange={(e) => f.set({ pre: e.currentTarget.checked })} />}
        {!hands && <Text size="sm" c="dimmed">{u.docker ? 'In Docker, a new version is installed on the Docker host, so here you are only told about it.' : `This gateway follows the branch ${u.branch}, which may hold unfinished work, so nothing is installed automatically.`}</Text>}
      </Stack>
      <SaveBar f={f} save={async (d) => { await saveSettings(() => ({ updates: { mode: d.mode as 'off' | 'notify' | 'auto', pre: d.pre, every: Number(d.every), at: d.at } })); if (d.pre !== s.pre) onSaved(); }} />
    </Card>
  );
}
