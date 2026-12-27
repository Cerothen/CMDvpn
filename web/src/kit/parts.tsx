import { ActionIcon, Code, CopyButton, Group, Popover, Stack, Text } from '@mantine/core';
import { IconCheck, IconCopy, IconInfoCircle } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';

/** Label left and dimmed, value right: the lines of a status card. */
export const Line = ({ label, children }: { label: string; children: ReactNode }) => <Group justify="space-between" gap="xs" wrap="nowrap"><Text size="sm" c="dimmed">{label}</Text><Text size="sm" ta="right" component="div">{children}</Text></Group>;

/** The (i) that explains one field. It sits inside a <label>, which must not react to it. */
export function Info({ text }: { text: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <Popover width={300} position="top" withArrow shadow="md" opened={opened} onChange={setOpened} withinPortal>
      <Popover.Target>
        <ActionIcon variant="transparent" size={18} color="gray" className="ui-info" aria-label="What is this?" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpened((o) => !o); }}><IconInfoCircle size={15} /></ActionIcon>
      </Popover.Target>
      <Popover.Dropdown onClick={(e) => e.stopPropagation()}><Text size="sm" fw={400}>{text}</Text></Popover.Dropdown>
    </Popover>
  );
}
/** <TextInput {...info('Port', 'Where the proxy listens.')} /> */
export const info = (label: string, text: string) => ({ label: <>{label}<Info text={text} /></>, 'aria-label': label });


/** A value or command that is there to be copied. */
export const Copy = ({ value, label }: { value: string; label?: string }) => (
  <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
    <Code style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{value}</Code>
    <CopyButton value={value}>{({ copied, copy }) => <ActionIcon variant="subtle" size="sm" onClick={copy} aria-label={copied ? 'Copied' : `Copy ${label ?? value}`} title={copied ? 'Copied' : 'Copy'}>{copied ? <IconCheck size={14} /> : <IconCopy size={14} />}</ActionIcon>}</CopyButton>
  </Group>
);
/** A value with a quieter line below it. */
export const Two = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => <Stack gap={0}><Text inherit component="div">{children}</Text>{sub && <Text size="xs" c="dimmed" component="div">{sub}</Text>}</Stack>;
