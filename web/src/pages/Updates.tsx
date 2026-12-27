import { Alert, Badge, Button, Card, Code, Group, Loader, Stack, Switch, Text, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, expectNewPage, useStatus, type Updates as Info } from '../app/api';
import { ago } from '../app/format';
import { useConfirm } from '../kit/Confirm';
import { act } from '../kit/form';
import { Line } from '../kit/parts';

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
          {u.branch === 'main' && <Switch label="Include pre-releases" description="Newer, but less tested." checked={u.pre} disabled={u.running || !up} onChange={(e) => void send('updateCheck', { pre: e.currentTarget.checked })} />}
          {!up && <Text size="sm" c="dimmed">Updates are downloaded through the VPN, so connect one first.</Text>}
        </Stack>
        <Group justify="flex-end" mt="md">
          <Button variant={f?.newer ? 'default' : 'light'} disabled={!up || installing} loading={u.running && !installing} onClick={() => void send('updateCheck')}>Check now</Button>
          {(f?.newer || installing) && !u.docker && <Button disabled={!up && !installing} loading={installing} onClick={() => void install()}>Install</Button>}
        </Group>
      </Card>
      {installing && <Card withBorder><Title order={5} mb="xs">Installing</Title><Text size="sm" c="dimmed" mb="xs">This page stops answering for a moment, then asks you to sign in again.</Text>{!!u.lines.length && <Code block>{u.lines.join('\n')}</Code>}</Card>}
      {f?.newer && u.docker && <Card withBorder><Title order={5} mb="xs">Install it on the Docker host</Title><Text size="sm" c="dimmed" mb="xs">In the folder with compose.yaml. Clients are cut off for a moment. Your settings are kept.</Text><Code block>docker compose pull{'\n'}docker compose up -d</Code></Card>}
      {f?.newer && f.notes && <Card withBorder><Title order={5} mb="xs">What's new</Title><Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{f.notes}</Text></Card>}
    </Stack>
  );
}
