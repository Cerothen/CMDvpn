import { ActionIcon, Button, Code, CopyButton, Group, Stack, Text } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { t } from '../i18n';

/** Label left and dimmed, value right: the lines of a status card. */
export const Line = ({ label, children }: { label: string; children: ReactNode }) => <Group justify="space-between" gap="xs" wrap="nowrap"><Text size="sm" c="dimmed">{label}</Text><Text size="sm" ta="right" component="div">{children}</Text></Group>;

/** A value or command that is there to be copied. */
export const Copy = ({ value, label }: { value: string; label?: string }) => (
  <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
    <Code style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{value}</Code>
    <CopyButton value={value}>{({ copied, copy }) => <ActionIcon variant="subtle" size="sm" onClick={copy} aria-label={copied ? t('parts.copied') : t('parts.copy', { x: label ?? value })} title={copied ? t('parts.copied') : t('parts.copy2')}>{copied ? <IconCheck size={14} /> : <IconCopy size={14} />}</ActionIcon>}</CopyButton>
  </Group>
);
/** One or more lines for a terminal. Long ones scroll, so that what is copied is also what is read. */
export const CopyBlock = ({ value, tall }: { value: string; /** Scrolls instead of growing. */ tall?: boolean }) => (
  <Stack gap={4}>
    <Code block tabIndex={0} mah={tall ? '60vh' : undefined} style={{ overflow: 'auto' }}>{value}</Code>
    <CopyButton value={value}>{({ copied, copy }) => <Button variant="light" size="xs" style={{ alignSelf: 'flex-start' }} leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />} onClick={copy}>{copied ? t('parts.copied') : t('parts.copy2')}</Button>}</CopyButton>
  </Stack>
);
/** A value with a quieter line below it. */
export const Two = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => <Stack gap={0}><Text inherit component="div">{children}</Text>{sub && <Text size="xs" c="dimmed" component="div">{sub}</Text>}</Stack>;
