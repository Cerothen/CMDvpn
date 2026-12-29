import { ActionIcon, Badge, Button, Card, Center, Checkbox, CloseButton, Group, Loader, Menu, Pagination, Select, Stack, Text, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconDotsVertical, IconFilter } from '@tabler/icons-react';
import { DataTable as Table, type DataTableSortStatus } from 'mantine-datatable';
import { useMemo, useState, type ReactNode } from 'react';
import { t } from '../i18n';

export interface Column<T> {
  key: string;
  title: string;
  /** Plain value for sorting and filtering. */
  value: (row: T) => string | number | null | undefined;
  render?: (row: T) => ReactNode;
  filter?: 'text' | 'select';
  /** What the column becomes in the cards of a small screen; without it, it is left out there. */
  card?: 'title' | 'badge' | 'line';
}
export interface RowAction<T> { label: string; icon?: ReactNode; color?: string; onClick: (row: T) => void; hidden?: (row: T) => boolean }
export interface DataTableProps<T> {
  rows: T[]; pageSize?: number; sort?: DataTableSortStatus<T>; columns: Column<T>[]; id: (row: T) => string; name?: (row: T) => string; loading?: boolean; empty?: string;
  onOpen?: (row: T) => void; /** false: this row has no editor. */ canOpen?: (row: T) => boolean; openLabel?: string; actions?: RowAction<T>[];
  /** Either one turns on the tick boxes. */
  bulk?: { label: string; onClick: (rows: T[]) => void }[]; onBulkDelete?: (rows: T[]) => void;
}
const cmp = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));

/** The one table for every list. */
export function DataTable<T>(p: DataTableProps<T>) {
  const small = useMediaQuery('(max-width: 62em)');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<DataTableSortStatus<T>>(p.sort ?? { columnAccessor: p.columns[0].key, direction: 'asc' });
  const [ticked, setTicked] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const col = (k: string) => p.columns.find((c) => c.key === k);
  const all = useMemo(() => {
    const kept = p.rows.filter((r) => Object.entries(filters).every(([k, f]) => {
      const v = String(col(k)?.value(r) ?? '');
      return !f || (col(k)?.filter === 'select' ? v === f : v.toLowerCase().includes(f.toLowerCase()));
    }));
    const by = col(String(sort.columnAccessor));
    return by ? kept.sort((a, b) => (sort.direction === 'asc' ? 1 : -1) * cmp(by.value(a), by.value(b))) : kept;
  }, [p.rows, p.columns, filters, sort]);
  const per = p.pageSize ?? Infinity, pages = Math.max(1, Math.ceil(all.length / per)), at = Math.min(page, pages);
  const rows = p.pageSize ? all.slice((at - 1) * per, at * per) : all;
  const pager = pages > 1 && <Group justify="space-between" mt="xs"><Text size="xs" c="dimmed">{t('dataTable.toOf', { x: (at - 1) * per + 1, x2: Math.min(at * per, all.length), n: all.length })}</Text><Pagination size="sm" total={pages} value={at} onChange={setPage} getControlProps={(c) => ({ 'aria-label': c === 'next' ? t('dataTable.nextPage') : t('dataTable.previousPage') })} /></Group>;
  const selectable = !!p.onBulkDelete || !!p.bulk?.length;
  const chosen = p.rows.filter((r) => ticked.includes(p.id(r)));
  const active = Object.entries(filters).filter(([, v]) => v);
  const set = (k: string, v: string) => setFilters((f) => ({ ...f, [k]: v }));

  const control = (c: Column<T>) => (c.filter === 'select'
    ? <Select size="xs" clearable data={[...new Set(p.rows.map((r) => String(c.value(r) ?? '')))].filter(Boolean).sort(cmp)} value={filters[c.key] || null} onChange={(v) => set(c.key, v ?? '')} placeholder={c.title} aria-label={c.title} />
    : <TextInput size="xs" value={filters[c.key] ?? ''} onChange={(e) => set(c.key, e.currentTarget.value)} placeholder={c.title} aria-label={c.title} />);
  const opens = (row: T) => !!p.onOpen && (p.canOpen?.(row) ?? true);
  const buttons = (row: T) => {
    const more = (p.actions ?? []).filter((a) => !a.hidden?.(row));
    return (
      <Group gap={4} wrap="nowrap" justify="flex-end" onClick={(e) => e.stopPropagation()}>
        {opens(row) && <Button size="compact-sm" variant="light" onClick={() => p.onOpen!(row)}>{p.openLabel ?? t('common.edit')}</Button>}
        {more.length > 0 && (
          <Menu position="bottom-end" withinPortal>
            <Menu.Target><ActionIcon variant="subtle" aria-label={p.name ? t('dataTable.moreActionsFor', { row: p.name(row) }) : t('dataTable.moreActions')}><IconDotsVertical size={16} /></ActionIcon></Menu.Target>
            <Menu.Dropdown>{more.map((a) => <Menu.Item key={a.label} color={a.color} leftSection={a.icon} onClick={() => a.onClick(row)}>{a.label}</Menu.Item>)}</Menu.Dropdown>
          </Menu>
        )}
      </Group>
    );
  };
  const toolbar = (active.length > 0 || chosen.length > 0) && (
    <Group gap="md" mb="xs">
      {chosen.length > 0 && (
        <Group gap="xs">
          <Text size="sm">{t('common.selected', { n: chosen.length })}</Text>
          {p.bulk?.map((b) => <Button key={b.label} size="compact-sm" onClick={() => b.onClick(chosen)}>{b.label}</Button>)}
          {p.onBulkDelete && <Button size="compact-sm" variant="light" color="red" onClick={() => p.onBulkDelete!(chosen)}>{t('common.delete')}</Button>}
          <Button size="compact-sm" variant="subtle" onClick={() => setTicked([])}>{t('common.clearSelection')}</Button>
        </Group>
      )}
      {active.length > 0 && (
        <Group gap="xs">
          <IconFilter size={14} />
          {active.map(([k, v]) => <Badge key={k} variant="light" rightSection={<CloseButton size={12} aria-label={t('dataTable.clear')} onClick={() => set(k, '')} />}>{col(k)?.title}: {v}</Badge>)}
          <Button size="compact-xs" variant="subtle" onClick={() => setFilters({})}>{t('dataTable.clearAll')}</Button>
        </Group>
      )}
    </Group>
  );
  const nothing = <Text size="sm" c="dimmed" ta="center" py="md">{p.empty ?? t('dataTable.nothingHereYet')}</Text>;
  const show = (c: Column<T>, r: T) => (c.render ? c.render(r) : String(c.value(r) ?? ''));

  if (small) {
    const title = p.columns.find((c) => c.card === 'title') ?? p.columns[0], badge = p.columns.find((c) => c.card === 'badge');
    return (
      <Stack gap="xs">
        <Group gap="xs">{p.columns.filter((c) => c.filter).map((c) => <div key={c.key} style={{ flex: '1 1 140px' }}>{control(c)}</div>)}</Group>
        {toolbar}
        {rows.length === 0 && (p.loading ? <Center py="md"><Loader size="sm" /></Center> : nothing)}
        {rows.map((r) => (
          <Card key={p.id(r)} withBorder padding="sm" onClick={() => { if (opens(r)) p.onOpen!(r); }} style={{ cursor: opens(r) ? 'pointer' : undefined }}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              {selectable && <Checkbox aria-label={t('dataTable.select', { x: p.name?.(r) ?? '' })} checked={ticked.includes(p.id(r))} onClick={(e) => e.stopPropagation()} onChange={(e) => setTicked(e.currentTarget.checked ? [...ticked, p.id(r)] : ticked.filter((x) => x !== p.id(r)))} />}
              <Text fw={600} component="div" style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>{show(title, r)}</Text>
              <Group gap="xs" wrap="nowrap">{badge && show(badge, r)}{buttons(r)}</Group>
            </Group>
            <Stack gap={2} mt={4} pl={selectable ? 36 : 0}>
                {p.columns.filter((c) => c.card === 'line').map((c) => <Group key={c.key} gap={6} align="flex-start" wrap="nowrap"><Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>{c.title}:</Text><Text size="sm" component="div" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{show(c, r)}</Text></Group>)}
            </Stack>
          </Card>
        ))}
        {pager}
      </Stack>
    );
  }
  return (
    <div>
      {toolbar}
      <Table<T>
        withTableBorder borderRadius="md" striped highlightOnHover pinFirstColumn pinLastColumn
        minHeight={rows.length ? undefined : 150} fetching={p.loading} customLoader={<Loader size="sm" />} emptyState={p.loading || rows.length ? <span /> : nothing}
        records={rows} idAccessor={(r) => p.id(r)} sortStatus={sort} onSortStatusChange={setSort}
        selectedRecords={selectable ? chosen : undefined} onSelectedRecordsChange={selectable ? (r) => setTicked(r.map(p.id)) : undefined}
        onRowClick={p.onOpen ? ({ record }) => { if (opens(record)) p.onOpen!(record); } : undefined}
        columns={[
          ...p.columns.map((c) => ({ accessor: c.key, title: c.title, sortable: true, render: (r: T) => show(c, r), filter: c.filter && control(c), filtering: !!filters[c.key] })),
          ...(p.onOpen || p.actions?.length ? [{ accessor: '__actions', title: '', width: 150, textAlign: 'right' as const, render: buttons }] : []),
        ]}
      />
      {pager}
    </div>
  );
}
