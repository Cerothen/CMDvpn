import { Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api, type SystemCheck } from '../app/api';
import { agoMid } from '../app/format';
import { Copy } from '../kit/parts';
import { t } from '../i18n';
import { say } from '../app/gateway';

const WORD = () => ({ ok: ['OK', 'green'], warn: [t('system.careful'), 'yellow'], bad: [t('common.problem'), 'red'], unknown: [t('system.unknown'), 'gray'] }) as const;

function Row({ c }: { c: SystemCheck }) {
  const [word, color] = WORD()[c.status];
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Badge variant="light" tt="none" color={color} miw={76} style={{ flexShrink: 0 }}>{word}</Badge>
      <Stack gap={4} style={{ minWidth: 0 }}>
        <Text size="sm" fw={600}>{say(c.name)}</Text>
        <Text size="sm" c={c.status === 'ok' ? 'dimmed' : undefined}>{say(c.detail)}{c.effect && `. ${say(c.effect)}.`}</Text>
        {c.fix && <><Text size="xs" c="dimmed">{t('system.toFixIt', { where: say(c.fix.where) })}</Text>{c.fix.commands.map((x) => <Copy key={x} value={x} />)}</>}
      </Stack>
    </Group>
  );
}

export function System() {
  const { data, error, isFetching, refetch } = useQuery({ queryKey: ['system'], queryFn: () => api<{ at: number; checks: SystemCheck[] }>('system') });
  if (!data) return error ? <Alert color="red">{error.message}</Alert> : <Group gap="xs"><Loader size="sm" /><Text size="sm">{t('system.checkingTheSystem')}</Text></Group>;
  const wrong = data.checks.filter((c) => c.status === 'bad').length, careful = data.checks.filter((c) => c.status === 'warn').length;
  return (
    <Stack>
      <Group justify="space-between">
        <Text size="sm" c="dimmed">{[wrong ? t('system.found', { count: wrong }) : careful ? t('system.works', { count: careful }) : t('system.everythingIsAsItShould'), t('system.checked', { at: agoMid(data.at) })].join(' ')}</Text>
        <Button variant="light" loading={isFetching} onClick={() => void refetch()}>{t('system.checkAgain')}</Button>
      </Group>
      {error && <Alert color="red">{error.message}</Alert>}
      <SimpleGrid cols={{ base: 1, lg: 2 }}>{[...new Set(data.checks.map((c) => c.group))].map((g) => <Card key={g} withBorder><Title order={5} mb="sm">{say(g)}</Title><Stack gap="sm">{data.checks.filter((c) => c.group === g).map((c) => <Row key={c.name} c={c} />)}</Stack></Card>)}</SimpleGrid>
    </Stack>
  );
}
