import { ActionIcon, Badge, Button, Group, Menu, Paper, Popover, Select, Stack, Text, TextInput, UnstyledButton, type SelectProps } from '@mantine/core';
import { IconChevronDown, IconPencil, IconPlus, IconX } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { useEditor } from './EditorStack';
import { SortableCards, type SortParts } from './Sortable';

export interface Choice { value: string; label: string; /** Tells items apart, such as a type or what else it is linked to. */ hint?: string; /** It can't be opened, because it is built in. */ fixed?: boolean }
const byName = (a: Choice, b: Choice) => a.label.localeCompare(b.label, undefined, { numeric: true });

/** One linked item: choose it, open it, or make a new one that is chosen after its Save. `none` is a first choice that links nothing. */
export function PickLink({ kind, options, value, onChange, none, newLabel, clearable, ...rest }: { kind: string; options: Choice[]; value: string; onChange: (id: string) => void; none?: string; newLabel?: string; clearable?: boolean } & Pick<SelectProps, 'label' | 'description' | 'error' | 'placeholder' | 'aria-label'>) {
  const editor = useEditor(), NONE = '-';
  const data = [...(none ? [{ value: NONE, label: none }] : []), ...[...options].sort(byName).map((o) => ({ value: o.value, label: o.hint ? `${o.label} (${o.hint})` : o.label }))];
  return (
    <Group gap="xs" align="flex-start" className="ui-row">
      <Select {...rest} searchable clearable={clearable} allowDeselect={!!clearable} style={{ flex: '1 1 220px' }} data={data} value={value || (none ? NONE : null)} onChange={(v) => onChange(!v || v === NONE ? '' : v)} />
      {value && <ActionIcon variant="default" size="lg" aria-label={t('common.open')} title={t('common.open')} onClick={() => editor.open(kind, value)}><IconPencil size={16} /></ActionIcon>}
      <Button variant="light" leftSection={<IconPlus size={14} />} onClick={() => editor.open(kind, null, onChange)}>{newLabel ?? t(`kind.${kind}.new`)}</Button>
    </Group>
  );
}

/** Several linked items: each opens, ✕ only removes the link. `ordered`: their order counts, and can be changed. */
export function LinkList({ kind, options, value, onChange, extra, ordered, empty }: { ordered?: boolean; /** What it means that nothing is linked. */ empty?: string; kind: string; options: Choice[]; value: string[]; onChange: (ids: string[]) => void; /** More about the link itself, in its row. */ extra?: (id: string) => ReactNode }) {
  const editor = useEditor(), [find, setFind] = useState('');
  const known = new Map(options.map((o) => [o.value, o]));
  const linked = value.map((id): Choice => known.get(id) ?? { value: id, label: '…' }), rows = ordered ? linked : linked.sort(byName), free = options.filter((o) => !value.includes(o.value)).sort(byName);
  const row = (o: Choice, i?: number, sort?: SortParts) => (
    <Group gap="xs" wrap="nowrap">
      {sort?.handle}{i !== undefined && <Text size="sm" c="dimmed" w={18} ta="right">{i + 1}</Text>}
      {o.fixed ? <Text size="sm" truncate style={{ flex: '1 1 120px', minWidth: 0 }}>{o.label}</Text> : <UnstyledButton onClick={() => editor.open(kind, o.value)} style={{ flex: '1 1 120px', minWidth: 0 }}><Text size="sm" truncate>{o.label}</Text></UnstyledButton>}
      {o.hint && <Badge size="sm" variant="light" color="gray" tt="none">{o.hint}</Badge>}
      {extra?.(o.value)}
      {sort?.arrows}
      <ActionIcon variant="subtle" color="red" aria-label={t('links.remove', { name: o.label })} title={t('links.removeHint')} onClick={() => onChange(value.filter((x) => x !== o.value))}><IconX size={16} /></ActionIcon>
    </Group>
  );
  const move = (from: number, to: number) => { if (from < 0 || to < 0 || from === to) return; const next = [...value]; next.splice(to, 0, ...next.splice(from, 1)); onChange(next); };
  return (
    <div>
      <Menu position="bottom-start" withinPortal onClose={() => setFind('')}>
        <Menu.Target><Button variant="default" mb="xs" leftSection={<IconPlus size={16} />} rightSection={<IconChevronDown size={14} />}>{t('links.link')}</Button></Menu.Target>
        <Menu.Dropdown mah={320} style={{ overflowY: 'auto' }}>
          {free.length > 8 && <TextInput size="xs" m={4} placeholder={t('links.find')} aria-label={t('links.find')} value={find} onChange={(e) => setFind(e.currentTarget.value)} />}
          {free.filter((o) => o.label.toLowerCase().includes(find.trim().toLowerCase())).map((o) => <Menu.Item key={o.value} rightSection={o.hint && <Text size="xs" c="dimmed">{o.hint}</Text>} onClick={() => onChange([...value, o.value])}>{o.label}</Menu.Item>)}
          {!free.length && <Menu.Label>{options.length ? t('links.nothingToLink') : t('links.none')}</Menu.Label>}
          <Menu.Divider /><Menu.Item leftSection={<IconPlus size={14} />} onClick={() => editor.open(kind, null, (id) => onChange([...value, id]))}>{t('links.createNew')}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {ordered ? <SortableCards small items={rows.map((o) => ({ ...o, id: o.value, name: o.label }))} onMove={move}>{(o, i, sort) => row(o, i, sort)}</SortableCards>
        : rows.map((o) => <Paper key={o.value} withBorder p="xs" mb={6}>{row(o)}</Paper>)}
      {!rows.length && <Text size="sm" c="dimmed">{empty ?? t('links.empty')}</Text>}
    </div>
  );
}

export interface Use { kind: string; id: string; name: string }
/** How many items use this one; a click lists them by kind, and each opens. */
export function UsedBy({ uses }: { uses: Use[] }) {
  const editor = useEditor(), [open, setOpen] = useState(false);
  if (!uses.length) return <Text size="sm" c="dimmed" span>0</Text>;
  return (
    <Popover opened={open} onChange={setOpen} position="bottom-start" withArrow shadow="md" withinPortal>
      <Popover.Target><Badge component="button" type="button" variant="light" style={{ cursor: 'pointer' }} aria-label={t('links.usedByCount', { count: uses.length })} onClick={(e) => { e.stopPropagation(); setOpen((x) => !x); }}>{uses.length}</Badge></Popover.Target>
      <Popover.Dropdown p="xs" onClick={(e) => e.stopPropagation()}>
        {[...new Set(uses.map((u) => u.kind))].map((k) => (
          <Stack key={k} gap={2}>
            <Text size="xs" c="dimmed">{t(`kind.${k}.many`)}</Text>
            {uses.filter((u) => u.kind === k).map((u) => <Button key={u.id} size="compact-sm" variant="subtle" justify="flex-start" onClick={() => { setOpen(false); editor.open(u.kind, u.id); }}>{u.name}</Button>)}
          </Stack>
        ))}
      </Popover.Dropdown>
    </Popover>
  );
}
