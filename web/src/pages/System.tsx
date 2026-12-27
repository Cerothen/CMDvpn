import { Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api, type SystemCheck } from '../app/api';
import { ago, plural } from '../app/format';
import { Copy } from '../kit/parts';

const WORD = { ok: ['OK', 'green'], warn: ['Careful', 'yellow'], bad: ['Problem', 'red'], unknown: ['Unknown', 'gray'] } as const;

function Row({ c }: { c: SystemCheck }) {
  const [word, color] = WORD[c.status];
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Badge variant="light" tt="none" color={color} miw={76} style={{ flexShrink: 0 }}>{word}</Badge>
      <Stack gap={4} style={{ minWidth: 0 }}>
        <Text size="sm" fw={600}>{c.name}</Text>
        <Text size="sm" c={c.status === 'ok' ? 'dimmed' : undefined}>{c.detail}{c.effect && `. ${c.effect}.`}</Text>
        {c.fix && <><Text size="xs" c="dimmed">To fix it: {c.fix.where.charAt(0).toLowerCase() + c.fix.where.slice(1)}:</Text>{c.fix.commands.map((x) => <Copy key={x} value={x} />)}</>}
      </Stack>
    </Group>
  );
}

export function System() {
  const { data, error, isFetching, refetch } = useQuery({ queryKey: ['system'], queryFn: () => api<{ at: number; checks: SystemCheck[] }>('system') });
  if (!data) return error ? <Alert color="red">{error.message}</Alert> : <Group gap="xs"><Loader size="sm" /><Text size="sm">Checking the system…</Text></Group>;
  const wrong = data.checks.filter((c) => c.status === 'bad').length, careful = data.checks.filter((c) => c.status === 'warn').length;
  return (
    <Stack>
      <Group justify="space-between">
        <Text size="sm" c="dimmed">{wrong ? `${plural(wrong, 'problem')} found.` : careful ? `Works. ${plural(careful, 'thing')} to know about.` : 'Everything is as it should be.'} Checked {ago(data.at).toLowerCase()}.</Text>
        <Button variant="light" loading={isFetching} onClick={() => void refetch()}>Check again</Button>
      </Group>
      {error && <Alert color="red">{error.message}</Alert>}
      <SimpleGrid cols={{ base: 1, lg: 2 }}>{[...new Set(data.checks.map((c) => c.group))].map((g) => <Card key={g} withBorder><Title order={5} mb="sm">{g}</Title><Stack gap="sm">{data.checks.filter((c) => c.group === g).map((c) => <Row key={c.name} c={c} />)}</Stack></Card>)}</SimpleGrid>
    </Stack>
  );
}
