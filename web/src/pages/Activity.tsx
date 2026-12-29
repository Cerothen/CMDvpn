import { Card, Text } from '@mantine/core';
import { useStatus } from '../app/api';
import { Events } from './Dashboard';
import { t } from '../i18n';

export function Activity() {
  const { events } = useStatus();
  return <Card withBorder>{events.length ? <Events list={events} /> : <Text size="sm" c="dimmed">{t('activity.nothingHasHappenedSinceThe')}</Text>}</Card>;
}
