import { Button, Group, Stack, Text } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { t } from '../i18n';
import { DataTable, type Column, type DataTableProps } from './DataTable';
import { useEditor } from './EditorStack';
import { UsedBy, type Use } from './Links';

type Item = { id: string; name: string };
/** The list page of a kind: what it is for, New, open, more actions, and which other items use each one. */
export function ItemList<T extends Item>({ kind, text, uses, columns, actions = [], onRemove, builtIn, canOpen = (r) => !builtIn?.(r), ...rest }: Omit<DataTableProps<T>, 'id' | 'name' | 'onOpen' | 'canOpen'> & { kind: string; text: string; /** Left out: nothing can link to this kind. */ uses?: (row: T) => Use[]; onRemove: (row: T) => void; /** Rows that can't be deleted. */ builtIn?: (row: T) => boolean; /** Left out: every row that isn't built in. */ canOpen?: (row: T) => boolean }) {
  const editor = useEditor();
  const used: Column<T>[] = uses ? [{ key: 'used', title: t('links.usedBy'), card: 'line', value: (r) => uses(r).length, render: (r) => <UsedBy uses={uses(r)} /> }] : [];
  return (
    <Stack>
      <Group justify="space-between"><Text size="sm" c="dimmed" style={{ flex: '1 1 260px' }}>{text}</Text><Button leftSection={<IconPlus size={16} />} onClick={() => editor.open(kind, null)}>{t(`kind.${kind}.new`)}</Button></Group>
      <DataTable<T> {...rest} id={(r) => r.id} name={(r) => r.name} canOpen={canOpen} onOpen={(r) => editor.open(kind, r.id)} columns={[...columns, ...used]}
        actions={[...actions, { label: t('common.delete'), color: 'red', onClick: onRemove, hidden: builtIn }]} />
    </Stack>
  );
}
